import {
  actOnSuggestion,
  addNote,
  addSessionCost,
  editSegmentText,
  getRole,
  getSession,
  getTermExplanation,
  insertClaims,
  insertClash,
  insertCoverageEvents,
  insertSegment,
  insertSuggestions,
  isSuggestionMoveRefused,
  listClaims,
  listCoverageEvents,
  listCoverageOverrides,
  listSegments,
  listSpeakers,
  listSuggestions,
  nextSegmentSeq,
  putTermExplanation,
  recordAudit,
  setCoverageOverride,
  setRollingSummary,
  setSessionCopilotRun,
  setSegmentSpeaker,
  setSpeakerRole,
  labelSegmentSpeaker,
  touchSession,
  transitionSession,
  withWorkspace,
  type Database,
  type InterviewSession,
  type Scope,
  type SuggestedQuestion,
} from "@ii/database";
import {
  checkBlocklist,
  coverageState,
  fallbackPick,
  isAiError,
  PRACTICE_VOICE,
  type AiRuntime,
  type ContextPack,
  type CopilotTurn,
  type LiveRun,
  type ValidSuggestion,
  type FallbackSuggestion,
} from "@ii/ai";
import {
  detectLanguage,
  PRACTICE_LIMIT_SECONDS,
  PRACTICE_WARNING_SECONDS,
  type Role,
} from "@ii/shared";
import type { ClientMessage, CoverageItem, ServerMessage, SuggestionOut } from "@ii/validation";
import { encodeVoicePart } from "@ii/shared/voice-codec";
import type { Logger } from "pino";
import { loadPack, loadStaticContext, speakerRole, type StaticContext } from "./context";
import { GenerationSlot } from "./generation";
import { TurnController, type Timers, realTimers } from "./turns";

/**
 * The live session hub (spec 06 design "Realtime protocol", "Turn flow", "Practice interviews").
 * One `LiveSession` per joined session: its socket, the push sequence with a 2-minute replay
 * buffer, the live run, the turn controller and the copilot turns. Logs hold session IDs, message
 * types and counts only.
 */

export type HubOptions = {
  db: Database;
  /** null: AI off (fallback questions only). */
  ai: AiRuntime | null;
  aiMode: "off" | "fake" | "live";
  turnGapMs: number;
  fallbackMs: number;
  sessionBudgetUsd: number;
  serviceTier: "priority" | "default";
  /** The speech voice is configured (practice answers are spoken). */
  speechReady: boolean;
  /** Practice time limit; tests shorten it. */
  practiceLimitMs?: number;
  practiceWarningMs?: number;
  logger: Logger;
  timers?: Timers;
  now?: () => number;
};

type Socket = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readyState: number;
};

const REPLAY_MS = 2 * 60 * 1000;
const MAX_SUGGESTIONS = 5;
const TURN_BUDGET_USD = 0.05;
const SUMMARY_EVERY = 6;
const SERVER_SEQ_BASE = 1_000_001;

export const toSuggestionOut = (r: SuggestedQuestion): SuggestionOut => ({
  id: r.id,
  type: r.type,
  question: r.question,
  why: r.why,
  targets: r.targets.slice(0, 5),
  sources: r.sources as SuggestionOut["sources"],
  keyPoints: r.keyPoints as SuggestionOut["keyPoints"],
  priority: (r.priority === 1 || r.priority === 3 ? r.priority : 2) as 1 | 2 | 3,
  status: r.status,
  origin: r.origin,
  shownAt: r.shownAt.toISOString(),
});

export class LiveSession {
  socket: Socket | null = null;
  serverSeq = 0;
  private buffer: { seq: number; at: number; message: ServerMessage }[] = [];
  stat: StaticContext | null = null;
  run: LiveRun | null = null;
  copilot: "live" | "fallback_only" | "ai_off" = "ai_off";
  paused = false;
  turnSeq = 0;
  private readonly generation = new GenerationSlot();
  readonly turns: TurnController;
  private termCalls: number[] = [];
  private practice = {
    answers: 0,
    /** The last queued candidate answer: the next one starts when it's spoken and stored. */
    queue: Promise.resolve(),
    waiting: null as null | { turnSeq: number; segmentIds: string[] },
    /** `playback_done` that arrived before the answer's segment was stored. */
    played: new Set<number>(),
    timers: [] as unknown[],
  };
  private ended = false;
  readonly startedAtMs: number;
  /**
   * Sequence numbers for segments this service makes (typed practice questions, the simulated
   * candidate): allocated in memory, above the client range (≤ 1,000,000), so concurrent inserts
   * never collide with each other or with client segments.
   */
  private segSeq: Promise<{ next: number }> | null = null;
  /** When the last socket left (idle sessions are finished after the replay window). */
  lastSocketAt: number | null = null;

  constructor(
    readonly hub: LiveHub,
    public session: InterviewSession,
    readonly userId: string,
    readonly role: Role,
  ) {
    this.startedAtMs = session.actualStartedAt.getTime();
    this.turns = new TurnController({
      gapMs: hub.opts.turnGapMs,
      timers: hub.opts.timers,
      onTurn: (turn) => {
        if (session.kind === "practice") {
          if (turn.role === "interviewer")
            void this.practiceAnswer().catch((e) => this.fail("practice_answer", e));
        } else if (turn.role === "candidate") {
          void this.copilotTurn(turn.segmentIds).catch((e) => this.fail("copilot_turn", e));
        }
      },
    });
  }

  get workspaceId() {
    return this.session.workspaceId;
  }

  scoped<T>(fn: (s: Scope) => Promise<T>): Promise<T> {
    return withWorkspace(
      this.hub.opts.db,
      { workspaceId: this.workspaceId, userId: this.userId },
      fn,
    );
  }

  private fail(where: string, err: unknown) {
    this.hub.opts.logger.warn(
      {
        event: "live_error",
        sessionId: this.session.id,
        where,
        code: isAiError(err) ? err.code : "error",
      },
      "live step failed",
    );
  }

  /* ------------------------------------------------------------------------------ pushing */

  push(message: ServerMessage): void {
    const withSeq = "serverSeq" in message ? { ...message, serverSeq: ++this.serverSeq } : message;
    const now = this.hub.now();
    if ("serverSeq" in withSeq) {
      this.buffer.push({ seq: withSeq.serverSeq as number, at: now, message: withSeq });
      while (this.buffer.length && now - this.buffer[0]!.at > REPLAY_MS) this.buffer.shift();
    }
    this.send(withSeq);
  }

  send(message: ServerMessage): void {
    if (this.socket && this.socket.readyState === 1) this.socket.send(JSON.stringify(message));
  }

  replayAfter(lastServerSeq: number): void {
    for (const b of this.buffer) if (b.seq > lastServerSeq) this.send(b.message);
  }

  /* ------------------------------------------------------------------------------- setup */

  async start(): Promise<void> {
    this.stat = await this.scoped((s) => loadStaticContext(s, this.session));
    const ai = this.hub.opts.ai;
    // What earlier runs of this session already spent (a rejoin after a restart starts a new
    // run): the session budget covers the whole interview, not each run (Req 24.2).
    const remaining = Math.max(0, this.hub.opts.sessionBudgetUsd - Number(this.session.aiCostUsd));
    if (!ai || !this.stat) {
      this.copilot = "ai_off";
    } else if (remaining < 0.01) {
      this.copilot = "fallback_only";
    } else {
      try {
        this.run = await ai.runner.startLive(
          { workspaceId: this.workspaceId, userId: this.userId },
          this.session.kind === "practice" ? "practice.live" : "copilot.live",
          { sessionId: this.session.id },
          {
            idempotencyKey: this.session.id,
            budgetUsd: remaining,
            role: this.role,
          },
        );
        await this.scoped((s) => setSessionCopilotRun(s, this.session.id, this.run!.runId));
        this.copilot = "live";
      } catch (e) {
        // Limits refused the run: the session keeps running on fallback questions (Req 24.4).
        this.fail("start_live", e);
        this.copilot = "fallback_only";
      }
    }
    if (this.session.kind === "practice") this.startPracticeClock();
    else this.startReminder();
    await this.openingSuggestions().catch((e) => this.fail("opening", e));
  }

  /**
   * Opening suggestions (D33): before the candidate has said anything, up to three open questions
   * from the interview plan, pinned first. No model call; no plan, no opening set. Only for a session with no suggestions yet; the join message
   * that follows carries them.
   */
  private async openingSuggestions() {
    if (!this.stat || this.ended) return;
    if ((await this.scoped((s) => listSuggestions(s, this.session.id))).length) return;
    const pack = await this.scoped((s) => loadPack(s, this.session, this.stat!, []));
    // Plan questions only: the must-have templates stay for the fallback during the interview.
    const items = fallbackPick(pack, 3).filter((i) => i.origin === "fallback_plan");
    if (!items.length) return;
    const rows = await this.scoped((s) =>
      insertSuggestions(
        s,
        this.session.id,
        items.map((i) => ({
          turnSeq: 0,
          type: i.type,
          question: i.question,
          why: "To open with: from your interview plan.",
          keyPoints: i.keyPoints,
          targets: i.targets,
          sources: i.sources,
          priority: i.priority,
          origin: i.origin,
          planItemId: i.planItemId,
        })),
      ),
    );
    const out = rows.map(toSuggestionOut);
    this.push({
      type: "suggestions.update",
      serverSeq: 0,
      turnSeq: 0,
      items: out,
      origin: out[0]!.origin,
    });
  }

  /**
   * The two-thirds reminder (Req 16.6): one quiet message at two thirds of the planned duration,
   * listing only must-haves not covered yet. Nothing when they're all covered.
   */
  private startReminder() {
    const minutes = this.stat?.plannedDurationMin;
    if (!minutes) return;
    const timers = this.hub.opts.timers ?? realTimers;
    const at = (minutes * 60_000 * 2) / 3 - (this.hub.now() - this.startedAtMs);
    if (at < 0) return;
    this.practice.timers.push(
      timers.set(() => {
        void this.scoped((s) => this.coverageItems(s))
          .then((items) => {
            const open = this.stat!.requirements.filter(
              (r) => r.must && items.find((i) => i.targetId === r.id)?.level === "not_covered",
            );
            if (!open.length) return;
            const names = open.map((r) => r.text).join(", ");
            const message = `Not covered yet: ${names}`.slice(0, 119);
            this.send({ type: "copilot.status", state: this.copilot, message });
          })
          .catch((e) => this.fail("reminder", e));
      }, at),
    );
  }

  async joinedState(): Promise<Extract<ServerMessage, { type: "session.joined" }>> {
    return this.scoped(async (s) => {
      const suggestions = await listSuggestions(s, this.session.id);
      return {
        type: "session.joined",
        serverSeq: this.serverSeq,
        copilot: this.copilot,
        coverage: await this.coverageItems(s),
        suggestions: suggestions
          .filter((x) => x.status === "shown" || x.status === "pinned")
          .slice(-20)
          .map(toSuggestionOut),
        speakers: (await listSpeakers(s, this.session.id)).slice(0, 20),
      };
    });
  }

  private async coverageItems(s: Scope): Promise<CoverageItem[]> {
    if (!this.stat) return [];
    const targets = [
      ...this.stat.requirements.map((r) => ({
        type: "requirement" as const,
        id: r.id,
        must: r.must,
      })),
      ...this.stat.competencies.map((c) => ({
        type: "competency" as const,
        id: c.id,
        must: false,
      })),
    ];
    const events = await listCoverageEvents(s, this.session.id);
    const overrides = await listCoverageOverrides(s, this.session.id);
    return coverageState(
      targets,
      events.map((e) => ({ targetId: e.targetId, level: e.level })),
      overrides.map((o) => ({ targetId: o.targetId, state: o.state })),
    );
  }

  /* ---------------------------------------------------------------------------- messages */

  /** Record client contact (throttled in the repository). */
  touch(): void {
    void this.scoped((s) => touchSession(s, this.session.id)).catch(() => {});
  }

  async handle(msg: ClientMessage): Promise<void> {
    this.touch();
    switch (msg.type) {
      case "segment.final":
        return this.onSegment(msg);
      case "transcript.edit": {
        const row = await this.scoped(async (s) => {
          const r = await editSegmentText(s, this.session.id, msg.segmentId, msg.text, this.userId);
          if (r)
            await recordAudit(s, {
              action: "transcript.edited",
              resourceType: "session",
              resourceId: this.session.id,
            });
          return r;
        });
        if (row)
          this.push({
            type: "transcript.updated",
            serverSeq: 0,
            segmentId: row.id,
            text: row.text ?? undefined,
          });
        return;
      }
      case "segment.speaker": {
        const row = await this.scoped(async (s) => {
          const r = await setSegmentSpeaker(
            s,
            this.session.id,
            msg.segmentId,
            msg.role,
            this.userId,
          );
          if (r)
            await recordAudit(s, {
              action: "transcript.speaker_changed",
              resourceType: "session",
              resourceId: this.session.id,
              metadata: { role: msg.role },
            });
          return r;
        });
        if (row)
          this.push({
            type: "transcript.updated",
            serverSeq: 0,
            segmentId: row.id,
            speaker: msg.role,
          });
        return;
      }
      case "speaker.assign": {
        await this.scoped(async (s) => {
          await setSpeakerRole(s, this.session.id, msg.speaker, msg.role, this.userId);
          await recordAudit(s, {
            action: "transcript.speaker_changed",
            resourceType: "session",
            resourceId: this.session.id,
            metadata: { role: msg.role },
          });
        });
        return;
      }
      case "capture.state": {
        this.paused = msg.state === "paused";
        if (this.paused) {
          this.generation.stop();
          this.send({
            type: "copilot.status",
            state: "paused",
            message: "Paused: nothing is recorded or sent.",
          });
        } else this.send({ type: "copilot.status", state: this.copilot, message: "" });
        return;
      }
      case "suggestion.action": {
        const res = await this.scoped((s) =>
          actOnSuggestion(
            s,
            this.session.id,
            msg.suggestionId,
            msg.action,
            msg.actionId,
            this.userId,
          ),
        ).catch((e: unknown) => (isSuggestionMoveRefused(e) ? null : Promise.reject(e)));
        if (res && !res.repeated)
          this.push({
            type: "suggestion.state",
            serverSeq: 0,
            suggestionId: res.row.id,
            status: res.row.status,
          });
        return;
      }
      case "note.add": {
        await this.scoped(async (s) => {
          if (
            await addNote(s, this.session.id, {
              id: msg.noteId,
              kind: msg.kind,
              atMs: msg.atMs,
              text: msg.text ?? null,
              authorId: this.userId,
            })
          )
            await recordAudit(s, {
              action: "session.note_added",
              resourceType: "session",
              resourceId: this.session.id,
              metadata: { kind: msg.kind },
            });
        });
        return;
      }
      case "coverage.set": {
        if (msg.targetType === "claim") return;
        // Only this session's own requirements and competencies (Req 29.2): an ID from another
        // role or workspace is ignored rather than stored.
        const known =
          msg.targetType === "requirement"
            ? this.stat?.requirements.some((r) => r.id === msg.targetId)
            : this.stat?.competencies.some((c) => c.id === msg.targetId);
        if (!known) return;
        const items = await this.scoped(async (s) => {
          await setCoverageOverride(
            s,
            this.session.id,
            msg.targetType,
            msg.targetId,
            msg.state,
            this.userId,
          );
          return this.coverageItems(s);
        });
        this.push({ type: "coverage.update", serverSeq: 0, turnSeq: this.turnSeq, items });
        return;
      }
      case "term.explain":
        // In the background: two model calls must not hold up the socket's queue (the
        // candidate's next transcript piece and its copilot turn wait behind it otherwise).
        void this.explainTerm(msg.requestId, msg.term).catch((e) => this.fail("term", e));
        return;
      case "practice.text_turn":
        return this.practiceTextTurn(msg.text);
      case "practice.playback_done": {
        const w = this.practice.waiting;
        if (w && w.turnSeq === msg.turnSeq) {
          this.practice.waiting = null;
          void this.copilotTurn(w.segmentIds).catch((e) => this.fail("copilot_turn", e));
        } else this.practice.played.add(msg.turnSeq);
        return;
      }
      default:
        return;
    }
  }

  private async onSegment(msg: Extract<ClientMessage, { type: "segment.final" }>) {
    if (this.paused) return;
    const { segment, map } = await this.scoped(async (s) => ({
      segment: (
        await insertSegment(s, this.session.id, {
          seq: msg.seq,
          channel: msg.channel,
          startMs: msg.startMs,
          endMs: msg.endMs,
          speaker: msg.speaker,
          text: msg.text,
          confidence: msg.confidence ?? null,
        })
      ).segment,
      map: new Map((await listSpeakers(s, this.session.id)).map((x) => [x.speaker, x.role])),
    }));
    this.send({ type: "segment.ack", seq: msg.seq, segmentId: segment.id });
    let role = speakerRole(segment, map);
    // ADR-031: in person on one microphone, an unlabelled line gets its speaker from the AI
    // (the interviewer can still mark or correct it). Lines are handled in order.
    if (msg.speaker === "pending" && this.session.captureMode === "in_person") {
      const auto = await this.autoSpeaker(msg.text).catch(() => null);
      if (auto) {
        const row = await this.scoped((s) =>
          labelSegmentSpeaker(s, this.session.id, segment.id, auto),
        );
        if (row) {
          role = auto;
          this.push({ type: "transcript.updated", serverSeq: 0, segmentId: row.id, speaker: auto });
        }
      }
    }
    this.recentLines = [...this.recentLines, { role, text: msg.text }].slice(-6);
    this.turns.push({
      segmentId: segment.id,
      role,
      text: msg.text,
      silenceMs: msg.silenceMs,
    });
  }

  /** The last few lines with their roles, for telling who said the next one (ADR-031). */
  private recentLines: { role: string; text: string }[] = [];

  private async autoSpeaker(text: string): Promise<"interviewer" | "candidate" | null> {
    const ai = this.hub.opts.ai;
    if (!this.run || !ai || !this.stat || text.trim().length < 2) return null;
    return ai.copilot.speakerOf(this.liveCtx(0.002), {
      roleTitle: this.stat.roleTitle,
      recent: this.recentLines,
      line: text,
    });
  }

  /* ------------------------------------------------------------------------- copilot turn */

  /**
   * One copilot turn (design.md "Turn flow"): a newer turn aborts this one; the fallback timer
   * fires at T0 + COPILOT_FALLBACK_MS if nothing was published; checked suggestions are pushed as
   * they pass (`suggestions.update` first, then `suggestions.append`, at most 5 shown).
   */
  async copilotTurn(segmentIds: string[]): Promise<void> {
    if (this.paused || !this.stat || this.ended) return;
    const gen = { signal: this.generation.start() };
    const turnSeq = ++this.turnSeq;
    const t0 = this.hub.now();
    let published = 0;
    const pack = await this.scoped((s) => loadPack(s, this.session, this.stat!, segmentIds));
    const shownNow: string[] = [];

    const publish = async (
      items: (ValidSuggestion | FallbackSuggestion)[],
      origin: SuggestedQuestion["origin"],
    ) => {
      if (gen.signal.aborted) return;
      const room = MAX_SUGGESTIONS - published;
      const take = items.slice(0, room);
      if (!take.length) return;
      const rows = await this.scoped((s) =>
        insertSuggestions(
          s,
          this.session.id,
          take.map((i) => ({
            turnSeq,
            type: i.type,
            question: i.question,
            why: i.why,
            keyPoints: i.keyPoints,
            targets: i.targets,
            sources: i.sources,
            priority: i.priority,
            origin: "origin" in i ? i.origin : origin,
            planItemId: i.planItemId,
          })),
        ),
      );
      shownNow.push(...take.map((i) => i.question));
      const out = rows.map(toSuggestionOut);
      if (published === 0)
        this.push({
          type: "suggestions.update",
          serverSeq: 0,
          turnSeq,
          items: out,
          origin: out[0]!.origin,
        });
      else this.push({ type: "suggestions.append", serverSeq: 0, turnSeq, items: out });
      published += rows.length;
    };

    /** Why model suggestions were dropped this turn (codes only, for the turn log). */
    const dropped: Record<string, number> = {};
    const fallback = async () => {
      if (published > 0 || gen.signal.aborted) return;
      const items = fallbackPick(pack, 3, shownNow);
      if (items.length) await publish(items, items[0]!.origin);
      else {
        dropped.NO_FALLBACK_LEFT = 1;
        this.send({
          type: "copilot.status",
          state: this.copilot,
          message: "No suggestions this turn.",
        });
      }
    };

    if (this.copilot !== "live" || !this.run) {
      await fallback();
      return;
    }
    const timers = this.hub.opts.timers ?? realTimers;
    const timer = timers.set(
      () => void fallback().catch((e) => this.fail("fallback", e)),
      this.hub.opts.fallbackMs,
    );
    const earlier = await this.scoped((s) => listClaims(s, this.session.id));
    const turn: CopilotTurn = {
      pack,
      turnSeq,
      serviceTier: this.hub.opts.serviceTier,
      earlierClaims: earlier
        .filter((c) => c.subject && c.value && c.quote)
        .map((c) => ({
          id: c.id,
          kind: c.kind,
          subject: c.subject!,
          value: c.value!,
          quote: c.quote!,
          atMs: c.atMs,
        })),
      onSuggestion: (s) => publish([s], "model"),
      onDropped: (reason) => (dropped[reason] = (dropped[reason] ?? 0) + 1),
      onCoverage: async (changes) => {
        if (gen.signal.aborted) return;
        const items = await this.scoped(async (s) => {
          await insertCoverageEvents(s, this.session.id, turnSeq, changes);
          return this.coverageItems(s);
        });
        this.push({ type: "coverage.update", serverSeq: 0, turnSeq, items });
      },
      onClaims: async (claims, clashes) => {
        if (gen.signal.aborted) return;
        const rows = await this.scoped((s) => insertClaims(s, this.session.id, turnSeq, claims));
        for (const c of clashes) {
          if (published >= MAX_SUGGESTIONS) break;
          const claim = rows[c.claimIndex];
          if (!claim) continue;
          const [sugg] = await this.scoped(async (s) => {
            const inserted = await insertSuggestions(s, this.session.id, [
              {
                turnSeq,
                type: "consistency",
                question: c.question,
                why: "Two statements about the same thing differ.",
                keyPoints: [],
                targets: [],
                sources: c.sources,
                priority: 1,
                origin: "claims",
              },
            ]);
            await insertClash(s, this.session.id, {
              claimId: claim.id,
              otherClaimId: c.otherClaimId,
              profileFactId: c.factId,
              suggestionId: inserted[0]!.id,
            });
            return inserted;
          });
          const out = [toSuggestionOut(sugg!)];
          if (published === 0)
            this.push({
              type: "suggestions.update",
              serverSeq: 0,
              turnSeq,
              items: out,
              origin: "claims",
            });
          else this.push({ type: "suggestions.append", serverSeq: 0, turnSeq, items: out });
          published++;
        }
      },
    };
    try {
      await this.run.invoke(turn, gen.signal, TURN_BUDGET_USD);
    } catch (e) {
      if (gen.signal.aborted) return;
      this.fail("suggest", e);
      if (isAiError(e) && e.code === "BUDGET_EXCEEDED") {
        this.copilot = "fallback_only";
        this.send({
          type: "copilot.status",
          state: "budget_spent",
          message: "The AI budget for this session is spent. Showing plan questions.",
        });
      }
      await fallback();
    } finally {
      timers.clear(timer);
      this.hub.opts.logger.info(
        {
          event: "copilot_turn",
          sessionId: this.session.id,
          turnSeq,
          published,
          dropped,
          ms: Math.round(this.hub.now() - t0),
        },
        "turn done",
      );
    }
    if (turnSeq % SUMMARY_EVERY === 0)
      void this.summarise(pack).catch((e) => this.fail("summarise", e));
  }

  private async summarise(pack: ContextPack) {
    if (!this.run || !this.hub.opts.ai) return;
    const ctx = this.liveCtx(0.01);
    const summary = await this.hub.opts.ai.copilot.summarise(
      ctx,
      pack.summary,
      pack.segments.slice(-30),
    );
    if (summary) {
      const lastSeq = pack.segments.length;
      await this.scoped((s) => setRollingSummary(s, this.session.id, summary, lastSeq));
      this.session = { ...this.session, rollingSummary: summary };
    }
  }

  private liveCtx(budgetUsd: number) {
    const rt = this.run!.runtime;
    return {
      workspace: rt.workspace,
      workflowRunId: rt.runId,
      budget: rt.budget.child({ maxCostMicros: Math.round(budgetUsd * 1_000_000) }, "call"),
      signal: rt.signal,
      serviceTier: this.hub.opts.serviceTier,
    };
  }

  /* ---------------------------------------------------------------------- term explainer */

  private async explainTerm(requestId: string, rawTerm: string) {
    const now = this.hub.now();
    this.termCalls = this.termCalls.filter((t) => now - t < 60_000);
    if (this.termCalls.length >= 20) return this.send({ type: "error", code: "RATE_LIMITED" });
    this.termCalls.push(now);
    const term = rawTerm.toLowerCase().trim().replace(/\s+/g, " ").slice(0, 60);
    const reply = (text: string | null) => this.send({ type: "term.explanation", requestId, text });
    if (
      !term ||
      term.split(" ").length > 6 ||
      checkBlocklist(term, "question").blocked ||
      !this.stat
    )
      return reply(null);
    const roleId = this.stat.roleId;
    const cached = await this.scoped((s) => getTermExplanation(s, roleId, term));
    if (cached) return reply(cached);
    if (!this.run || !this.hub.opts.ai) return reply(null);
    try {
      const ai = this.hub.opts.ai;
      const role = await this.scoped((s) => getRole(s, roleId));
      const out = await ai.copilot.explainTerm(this.liveCtx(0.005), {
        term,
        roleTitle: role?.title ?? "",
        roleSummary: role?.description ?? "",
        language: role?.interviewLanguage,
      });
      if (out.kind !== "term") return reply(null);
      const ok = await ai.copilot.screen(this.liveCtx(0.005), {
        question: out.text,
        why: "Term explanation.",
        keyPoints: [],
      });
      if (!ok) return reply(null);
      const text = out.text.slice(0, 160);
      await this.scoped((s) => putTermExplanation(s, roleId, term, text, 1));
      reply(text);
    } catch (e) {
      this.fail("term", e);
      reply(null);
    }
  }

  private async allocSeq(): Promise<number> {
    this.segSeq ??= this.scoped((s) => nextSegmentSeq(s, this.session.id)).then((n) => ({
      next: Math.max(SERVER_SEQ_BASE, n),
    }));
    const box = await this.segSeq;
    return box.next++;
  }

  /* ---------------------------------------------------------------------------- practice */

  private startPracticeClock() {
    const timers = this.hub.opts.timers ?? realTimers;
    const elapsed = this.hub.now() - this.startedAtMs;
    const limit = this.hub.opts.practiceLimitMs ?? PRACTICE_LIMIT_SECONDS * 1000;
    const warn = this.hub.opts.practiceWarningMs ?? PRACTICE_WARNING_SECONDS * 1000;
    this.practice.timers.push(
      timers.set(
        () =>
          this.send({
            type: "copilot.status",
            state: this.copilot,
            message: "2 minutes left in this practice.",
          }),
        Math.max(0, warn - elapsed),
      ),
      timers.set(
        () => void this.endPractice("time_limit").catch((e) => this.fail("practice_end", e)),
        Math.max(0, limit - elapsed),
      ),
    );
  }

  async endPractice(reason: "ended" | "time_limit"): Promise<void> {
    if (this.ended) return;
    await this.scoped((s) => getSession(s, this.session.id)).then(async (cur) => {
      if (cur?.status === "in_progress")
        await this.scoped((s) => transitionSession(s, this.session.id, "completed", { reason }));
    });
    this.send({ type: "session.status", sessionId: this.session.id, status: "completed" });
    await this.finish();
  }

  private async practiceTextTurn(text: string) {
    const seq = await this.allocSeq();
    const at = Math.max(0, Math.round(this.hub.now() - this.startedAtMs));
    const { segment } = await this.scoped((s) =>
      insertSegment(s, this.session.id, {
        seq,
        channel: "mic",
        startMs: at,
        endMs: at + 1,
        speaker: "interviewer",
        text,
      }),
    );
    this.push({
      type: "transcript.updated",
      serverSeq: 0,
      segmentId: segment.id,
      text,
      speaker: "interviewer",
      channel: "mic",
      startMs: at,
      endMs: at + 1,
    });
    this.turns.push({
      segmentId: segment.id,
      role: "interviewer",
      text,
      silenceMs: this.hub.opts.turnGapMs,
    });
  }

  /**
   * One answer at a time: a question asked while the candidate is still speaking is answered after
   * that answer is stored, so the candidate always knows what it already said.
   */
  private practiceAnswer(): Promise<void> {
    const next = this.practice.queue.then(() => this.answerAsCandidate());
    this.practice.queue = next.catch(() => {});
    return next;
  }

  /** The simulated candidate's answer (Req 31): text, then speech, then the copilot turn. */
  private async answerAsCandidate(): Promise<void> {
    if (!this.stat?.persona || this.ended) return;
    const ai = this.hub.opts.ai;
    const turnNo = ++this.practice.answers;
    const segments = await this.scoped((s) => listSegments(s, this.session.id));
    const conversation = segments
      .filter((s) => s.text)
      .map((s) => ({
        speaker: (s.channel === "synthetic" ? "candidate" : "interviewer") as
          "interviewer" | "candidate",
        text: s.text!,
      }));
    let text: string | null = null;
    let scripted = false;
    if (ai && this.run && this.copilot === "live") {
      try {
        text = await ai.copilot.candidateAnswer(this.liveCtx(0.03), {
          persona: this.stat.persona,
          cv: this.stat.facts.map((f) => `- ${f.text}`).join("\n"),
          weakSpots: this.session.practiceWeakSpots ?? [],
          requirementText: (id) => this.stat!.requirements.find((r) => r.id === id)?.text,
          conversation,
          turn: turnNo,
          // The practice candidate answers in the language the interviewer speaks.
          language:
            detectLanguage(
              conversation
                .filter((t) => t.speaker === "interviewer")
                .slice(-4)
                .map((t) => t.text)
                .join(" "),
            ) ?? this.stat.language,
        });
        if (!text.trim()) text = null;
      } catch (e) {
        this.fail("candidate", e);
      }
    }
    if (!text) {
      const answers = this.stat.persona.scriptedAnswers;
      text = answers.length
        ? answers[(turnNo - 1) % answers.length]!
        : "Sorry, could you repeat the question?";
      scripted = true;
    }
    const turnSeq = turnNo;
    this.push({ type: "practice.candidate_text", serverSeq: 0, turnSeq, text, scripted });
    const startMs = Math.max(0, Math.round(this.hub.now() - this.startedAtMs));
    const durationMs = await this.speak(text, turnSeq);
    const seq = await this.allocSeq();
    const { segment } = await this.scoped((s) =>
      insertSegment(s, this.session.id, {
        seq,
        channel: "synthetic",
        startMs,
        endMs: startMs + Math.max(durationMs, 1),
        speaker: "candidate",
        text,
      }),
    );
    this.push({
      type: "transcript.updated",
      serverSeq: 0,
      segmentId: segment.id,
      text,
      speaker: "candidate",
      channel: "synthetic",
      startMs,
      endMs: startMs + durationMs,
    });
    // The copilot turn runs when the browser has finished playing the answer (its push waits for
    // playback); a `playback_done` that came first starts it now.
    if (this.practice.played.delete(turnSeq)) {
      void this.copilotTurn([segment.id]).catch((e) => this.fail("copilot_turn", e));
    } else this.practice.waiting = { turnSeq, segmentIds: [segment.id] };
  }

  /**
   * Stream speech in parts of half a second, each coded to a sixth of its PCM size
   * (`@ii/shared/voice-codec`) so it keeps up on a slow connection; 0 when speech is off or fails.
   */
  private async speak(text: string, turnSeq: number): Promise<number> {
    const ai = this.hub.opts.ai;
    if (!ai || !this.run || !this.hub.opts.speechReady) {
      this.send({ type: "practice.audio_end", turnSeq, durationMs: 0 });
      return 0;
    }
    const rt = this.run.runtime;
    let part = 0;
    let pending: Uint8Array[] = [];
    let pendingBytes = 0;
    let total = 0;
    const flush = () => {
      if (!pendingBytes) return;
      const buf = Buffer.concat(
        pending.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)),
      );
      const coded = Buffer.from(encodeVoicePart(buf));
      this.send({
        type: "practice.audio",
        turnSeq,
        part: part++,
        data: coded.toString("base64"),
        codec: "adpcm16",
      });
      pending = [];
      pendingBytes = 0;
    };
    try {
      const it = ai.gateway.speak(
        {
          workspace: rt.workspace,
          workflowRunId: rt.runId,
          agent: PRACTICE_VOICE,
          prompt: null,
          budget: rt.budget.child({ maxCostMicros: 20_000 }, "speech"),
          signal: rt.signal,
        },
        {
          text,
          instructions:
            "You are a job candidate answering in a live interview. Sound natural and a little informal: vary your pace, pause briefly between sentences, and say the small hesitations in the text the way people do when they talk, not read.",
        },
      );
      for await (const chunk of it) {
        total += chunk.byteLength;
        pending.push(chunk);
        pendingBytes += chunk.byteLength;
        // Half a second: playback starts sooner, and each part stays small on a slow link.
        if (pendingBytes >= 24 * 1024) flush();
      }
      flush();
    } catch (e) {
      this.fail("speech", e);
    }
    const durationMs = Math.round((total / 2 / 24_000) * 1000);
    this.send({ type: "practice.audio_end", turnSeq, durationMs });
    return durationMs;
  }

  /* ------------------------------------------------------------------------------- finish */

  async finish(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.generation.stop();
    this.turns.dispose();
    const timers = this.hub.opts.timers ?? realTimers;
    for (const t of this.practice.timers) timers.clear(t);
    if (this.run) {
      const run = this.run;
      this.run = null;
      try {
        const { actualCostUsd } = await run.finish("succeeded");
        await this.scoped((s) => addSessionCost(s, this.session.id, actualCostUsd));
      } catch (e) {
        this.fail("finish", e);
      }
    }
    this.hub.forget(this);
  }
}

export class LiveHub {
  readonly sessions = new Map<string, LiveSession>();

  constructor(readonly opts: HubOptions) {}

  now(): number {
    return this.opts.now?.() ?? performance.timeOrigin + performance.now();
  }

  /** Join (or re-join) a session's live state. The caller has authorised the user. */
  async attach(
    session: InterviewSession,
    userId: string,
    role: Role,
    socket: Socket,
    lastServerSeq: number,
  ) {
    let live = this.sessions.get(session.id);
    if (!live) {
      live = new LiveSession(this, session, userId, role);
      this.sessions.set(session.id, live);
      await live.start();
    }
    if (live.socket && live.socket !== socket) live.socket.close(4409, "replaced");
    live.socket = socket;
    live.lastSocketAt = null;
    live.send(await live.joinedState());
    if (lastServerSeq > 0) live.replayAfter(lastServerSeq);
    return live;
  }

  detach(live: LiveSession, socket: Socket) {
    if (live.socket === socket) {
      live.socket = null;
      live.lastSocketAt = this.now();
    }
  }

  forget(live: LiveSession) {
    if (this.sessions.get(live.session.id) === live) this.sessions.delete(live.session.id);
  }

  /** Every 30 s: finish sessions that ended elsewhere (End route, sweep) or lost their socket. */
  async sweep(maxIdleMs = REPLAY_MS): Promise<void> {
    for (const live of [...this.sessions.values()]) {
      let cur;
      try {
        cur = await live.scoped((s) => getSession(s, live.session.id));
      } catch {
        // A database blip says nothing about the session: never end live interviews on it.
        continue;
      }
      const idle =
        !live.socket && live.lastSocketAt !== null && this.now() - live.lastSocketAt > maxIdleMs;
      if (!cur || cur.status !== "in_progress" || idle) await live.finish();
    }
  }

  async stop(): Promise<void> {
    for (const live of [...this.sessions.values()]) await live.finish();
  }
}
