import type { WorkspaceContext } from "@ii/database";
import type { ClaimKind, LiveSourceRef, WeakSpot } from "@ii/validation";
import { z } from "zod";
import type { BudgetHandle } from "../gateway/budget";
import type { AiGateway, CallContext } from "../gateway/gateway";
import type { PromptRegistry } from "../registry/prompts";
import type { AnyWorkflowDefinition, LiveGraph, WorkflowRuntime } from "../runtime/runner";
import type { SafetyFilter } from "../safety/classifier";
import { locateQuote } from "../safety/locate";
import {
  ClaimsOutput,
  COPILOT_CLAIMS,
  COPILOT_COVERAGE,
  COPILOT_SUGGEST,
  COPILOT_SUMMARISE,
  COPILOT_TERM,
  LiveCoverageOutput,
  PRACTICE_CANDIDATE,
  SummaryOutput,
  TermOutput,
  SpeakerOutput,
  COPILOT_SPEAKER,
} from "./copilot-agents";
import {
  applyCoverage,
  buildIdMap,
  clashQuestion,
  containsForbiddenWord,
  parseSuggestionLine,
  renderPack,
  gapTargets,
  validateSuggestion,
  type ContextPack,
  type CoverageChange,
  type DropReason,
  type IdMap,
  type ValidSuggestion,
} from "./copilot-core";

/**
 * The live copilot engine (spec 06 design "Graph", D27). One turn: suggestions stream as JSON
 * lines and each one is validated, safety-checked and published as soon as it's complete;
 * coverage and claims run in parallel and publish when ready. No checkpointer (D13): the durable
 * state is in the session tables.
 */

export type LiveCallContext = {
  workspace: WorkspaceContext;
  workflowRunId: string | null;
  budget: BudgetHandle;
  signal: AbortSignal;
  /** `priority` on the live path (D27, `LLM_LIVE_SERVICE_TIER`). */
  serviceTier: "priority" | "default";
};

export type CopilotEngineDeps = {
  gateway: AiGateway;
  prompts: PromptRegistry;
  /** The live classifier (fast tier, no reasoning, 2,000 ms, fail closed; D35). */
  safety: SafetyFilter;
};

/** The words "with no rule" are prompts' trusted variables; content goes in `<data>` blocks. */
const data = (id: string, text: string) => ({ id, text });

export class CopilotEngine {
  constructor(private readonly deps: CopilotEngineDeps) {}

  /**
   * Every call here is on the live path: reasoning `none`, the live service tier, and the `fast`
   * tier (D34: coverage, summaries and term explanations were on `small`, whose model refuses
   * `none`, so each one failed with 400 in the 18 Nov latency run).
   */
  private callCtx(
    ctx: LiveCallContext,
    agent: { id: string; version: number },
    rendered: { id: string; version: number; hash: string },
    timeoutMs: number,
  ): CallContext {
    return {
      workspace: ctx.workspace,
      workflowRunId: ctx.workflowRunId,
      agent,
      prompt: { id: rendered.id, version: rendered.version, hash: rendered.hash },
      budget: ctx.budget,
      signal: ctx.signal,
      timeoutMs,
      retry: { maxAttempts: 1 }, // late is worse than none
      live: { reasoningEffort: "none", serviceTier: ctx.serviceTier },
    };
  }

  /**
   * Stream suggestions; yield each line's verdict as soon as it's complete. Stops after `max`
   * valid ones. Validation in design order, then the safety filter on the question, why and key
   * points (fail closed).
   */
  async *suggest(
    ctx: LiveCallContext,
    pack: ContextPack,
    opts: { max?: number; request?: string } = {},
  ): AsyncGenerator<{ ok: ValidSuggestion; atMs: number } | { drop: DropReason | "UNPARSEABLE" }> {
    const ids = buildIdMap(pack);
    const v = renderPack(pack);
    const rendered = this.deps.prompts.render(
      COPILOT_SUGGEST.id,
      COPILOT_SUGGEST.version,
      {
        company_rules: v.rules,
        request:
          (opts.request ?? "The candidate just finished answering. Suggest the next questions.") +
          `\n\nCoverage so far:\n${v.coverage}\n\nAlready asked or shown:\n${v.shown}` +
          (v.summary ? `\n\nEarlier in the interview:\n${v.summary}` : ""),
        targets: data("targets", v.targets),
        cv_facts: data("cv-facts", v.facts),
        plan: data("plan", v.plan),
        transcript: data("transcript", v.transcript),
      },
      // ADR-035: everything before the conversation repeats turn after turn (cache point).
      { language: pack.language, cacheBefore: "transcript" },
    );
    const started = performance.now();
    const max = opts.max ?? 5;
    let kept = 0;
    const accepted: string[] = [];
    const acceptedGaps: string[] = [];
    type Item = { ok: ValidSuggestion; atMs: number } | { drop: DropReason | "UNPARSEABLE" };
    // A small channel: the stream producer and the parallel safety checks push results; this
    // generator yields them in completion order, so a checked suggestion goes out at once.
    const queue: Item[] = [];
    const waker: { wake: (() => void) | null } = { wake: null };
    let open = 0;
    let streamDone = false;
    let streamError: unknown = null;
    const push = (x: Item) => {
      queue.push(x);
      waker.wake?.();
      waker.wake = null;
    };
    const take = (line: string) => {
      const raw = parseSuggestionLine(line);
      if (!raw) return push({ drop: "UNPARSEABLE" });
      if (kept >= max) return;
      const res = validateSuggestion(raw, pack, ids, accepted, acceptedGaps);
      if ("drop" in res) return push(res);
      kept++;
      accepted.push(res.ok.question);
      acceptedGaps.push(...gapTargets(res.ok));
      open++;
      void this.screen(ctx, res.ok)
        .catch(() => false) // the classifier failing means blocked (fail closed)
        .then((allowed) => {
          open--;
          push(allowed ? { ok: res.ok, atMs: performance.now() - started } : { drop: "BLOCKED" });
        });
    };
    const stream = this.deps.gateway.stream(this.callCtx(ctx, COPILOT_SUGGEST, rendered, 3_500), {
      tier: "fast",
      instructions: rendered.instructions,
      messages: [
        { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
      ],
      maxOutputTokens: 1_400,
    });
    void (async () => {
      let buf = "";
      try {
        for await (const delta of stream) {
          buf += delta;
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (line.trim()) take(line);
          }
        }
        if (buf.trim()) take(buf);
      } catch (err) {
        streamError = err;
      } finally {
        streamDone = true;
        waker.wake?.();
        waker.wake = null;
      }
    })();
    for (;;) {
      if (queue.length) {
        yield queue.shift()!;
        continue;
      }
      if (streamDone && open === 0) break;
      await new Promise<void>((r) => (waker.wake = r));
    }
    // A stream that failed before any suggestion passed is the caller's fallback signal.
    if (streamError && kept === 0) throw streamError;
  }

  /** The safety filter on one suggestion's texts: every text must pass (fail closed). */
  async screen(
    ctx: LiveCallContext,
    s: { question: string; why: string; keyPoints: { text: string }[] },
  ): Promise<boolean> {
    const texts = [s.question, s.why, ...s.keyPoints.map((k) => k.text)];
    const { verdicts } = await this.deps.safety.check(texts, "question", ctx);
    return verdicts.every((v) => v.allowed);
  }

  /** `copilot.coverage` + `apply_coverage`. A failure returns no changes (the state stays). */
  async coverage(ctx: LiveCallContext, pack: ContextPack): Promise<CoverageChange[]> {
    const ids = buildIdMap(pack);
    const v = renderPack(pack);
    const rendered = this.deps.prompts.render(
      COPILOT_COVERAGE.id,
      COPILOT_COVERAGE.version,
      {
        request: "The candidate just finished an answer. What did it address?",
        targets: data("targets", v.targets),
        transcript: data("transcript", v.transcript),
      },
      { language: pack.language, cacheBefore: "transcript" },
    );
    try {
      const out = await this.deps.gateway.structured(
        this.callCtx(ctx, COPILOT_COVERAGE, rendered, 2_000),
        {
          tier: "fast",
          instructions: rendered.instructions,
          messages: [
            { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
          ],
          schema: LiveCoverageOutput,
          schemaName: "coverage",
          maxOutputTokens: 600,
        },
      );
      return applyCoverage(pack, ids, out.changes);
    } catch {
      return [];
    }
  }

  /**
   * `copilot.claims` + `match_claims`: keep claims whose quote is found in a cited candidate
   * segment; keep a clash only when both sides check out and kinds and subjects agree.
   */
  async claims(
    ctx: LiveCallContext,
    pack: ContextPack,
    earlier: readonly EarlierClaim[],
  ): Promise<{ claims: MatchedClaim[]; clashes: MatchedClash[] }> {
    const ids = buildIdMap(pack);
    const v = renderPack(pack);
    const rendered = this.deps.prompts.render(
      COPILOT_CLAIMS.id,
      COPILOT_CLAIMS.version,
      {
        request: "Extract the factual claims from the candidate's last answer.",
        earlier_claims: data(
          "earlier-claims",
          earlier.map((c) => `- ${c.id} [${c.kind}] ${c.subject}: ${c.value}`).join("\n") ||
            "(none)",
        ),
        cv_facts: data("cv-facts", v.facts),
        transcript: data("transcript", v.transcript),
      },
      { language: pack.language, cacheBefore: "transcript" },
    );
    let out: ClaimsOutput;
    try {
      out = await this.deps.gateway.structured(this.callCtx(ctx, COPILOT_CLAIMS, rendered, 4_000), {
        tier: "fast",
        instructions: rendered.instructions,
        messages: [
          { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
        ],
        schema: ClaimsOutput,
        schemaName: "claims",
        maxOutputTokens: 700,
      });
    } catch {
      return { claims: [], clashes: [] };
    }
    return matchClaims(pack, ids, out, earlier);
  }

  /** Every 6 turns (design "Rolling summary"); on failure the previous summary stays. */
  async summarise(
    ctx: LiveCallContext,
    previous: string | null,
    newSegments: ContextPack["segments"],
  ): Promise<string | null> {
    const rendered = this.deps.prompts.render(COPILOT_SUMMARISE.id, COPILOT_SUMMARISE.version, {
      request: "Update the summary with the new part of the conversation.",
      previous: data("previous", previous ?? "(none yet)"),
      transcript: data("transcript", newSegments.map((s) => `${s.speaker}: ${s.text}`).join("\n")),
    });
    try {
      const out = await this.deps.gateway.structured(
        this.callCtx(ctx, COPILOT_SUMMARISE, rendered, 3_000),
        {
          tier: "fast",
          instructions: rendered.instructions,
          messages: [
            { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
          ],
          schema: SummaryOutput,
          schemaName: "summary",
          maxOutputTokens: 300,
        },
      );
      return out.summary.trim().split(/\s+/).slice(0, 150).join(" ");
    } catch {
      return null;
    }
  }

  /**
   * In person on one microphone (ADR-031): who said the newest line, from the last few lines.
   * Null when unsure or when the call fails; the line then waits for a person's label.
   */
  async speakerOf(
    ctx: LiveCallContext,
    input: { roleTitle: string; recent: { role: string; text: string }[]; line: string },
  ): Promise<"interviewer" | "candidate" | null> {
    const rendered = this.deps.prompts.render(COPILOT_SPEAKER.id, COPILOT_SPEAKER.version, {
      context: `Interview for: ${input.roleTitle.slice(0, 120)}`,
      recent: data(
        "recent",
        input.recent
          .slice(-6)
          .map((r) => `[${r.role}] ${r.text.slice(0, 400)}`)
          .join("\n") || "(none yet)",
      ),
      line: data("line", input.line.slice(0, 800)),
    });
    try {
      const out = await this.deps.gateway.structured(
        this.callCtx(ctx, COPILOT_SPEAKER, rendered, 2_500),
        {
          tier: "small",
          instructions: rendered.instructions,
          messages: [
            { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
          ],
          schema: SpeakerOutput,
          schemaName: "speaker",
          maxOutputTokens: 40,
        },
      );
      return out.speaker === "unsure" ? null : out.speaker;
    } catch {
      return null;
    }
  }

  /** Term explanations (Req 22): the term and the role only, never candidate data. */
  async explainTerm(
    ctx: LiveCallContext,
    input: { term: string; roleTitle: string; roleSummary: string; language?: string },
  ): Promise<TermOutput> {
    const rendered = this.deps.prompts.render(
      COPILOT_TERM.id,
      COPILOT_TERM.version,
      {
        request: `Role: ${input.roleTitle.slice(0, 120)}. ${input.roleSummary.slice(0, 300)}`,
        term: data("term", input.term),
      },
      { language: input.language },
    );
    return this.deps.gateway.structured(this.callCtx(ctx, COPILOT_TERM, rendered, 3_000), {
      tier: "fast",
      instructions: rendered.instructions,
      messages: [
        { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
      ],
      schema: TermOutput,
      schemaName: "term",
      maxOutputTokens: 120,
    });
  }

  /**
   * The simulated candidate's next answer (practice, D31). Streamed and collected; plain text.
   */
  async candidateAnswer(
    ctx: LiveCallContext,
    input: {
      persona: {
        name: string;
        seniority: string;
        background: string;
        strengths: string[];
        gaps: string[];
      };
      cv: string;
      weakSpots: readonly WeakSpot[];
      requirementText: (id: string) => string | undefined;
      conversation: { speaker: "interviewer" | "candidate"; text: string }[];
      turn: number;
      /** ADR-029: the simulated candidate answers in the role's interview language. */
      language?: string;
    },
  ): Promise<string> {
    const rendered = this.deps.prompts.render(
      PRACTICE_CANDIDATE.id,
      PRACTICE_CANDIDATE.version,
      {
        request: `This is your answer number ${input.turn}.`,
        weak_spots: weakSpotInstructions(input.weakSpots, input.requirementText, input.turn),
        persona: data(
          "persona",
          `Name: ${input.persona.name}\nSeniority: ${input.persona.seniority}\nBackground: ${input.persona.background}\nStrengths: ${input.persona.strengths.join("; ")}\nGaps: ${input.persona.gaps.join("; ")}`,
        ),
        cv: data("cv", input.cv),
        conversation: data(
          "conversation",
          input.conversation
            .slice(-24)
            .map((t) => `${t.speaker === "interviewer" ? "Interviewer" : "You"}: ${t.text}`)
            .join("\n"),
        ),
      },
      { language: input.language },
    );
    let text = "";
    for await (const delta of this.deps.gateway.stream(
      this.callCtx(ctx, PRACTICE_CANDIDATE, rendered, 4_000),
      {
        tier: "fast",
        instructions: rendered.instructions,
        messages: [
          { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
        ],
        maxOutputTokens: 450,
      },
    ))
      text += delta;
    return cleanSpoken(text);
  }
}

/** What the speech model gets: no markdown, no stage directions, at most ~180 words. */
export function cleanSpoken(text: string): string {
  return text
    .replace(/\*\*?|__|`|#+/g, "")
    .replace(/^\s*(?:you|candidate|me)\s*:\s*/i, "")
    .replace(/\[[^\]]{0,40}\]|\((?:pauses?|laughs?|smiles?)[^)]*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 180)
    .join(" ");
}

/** Weak spots as plain instructions about the fictional answers (design "Practice interviews"). */
export function weakSpotInstructions(
  spots: readonly WeakSpot[],
  requirementText: (id: string) => string | undefined,
  turn: number,
): string {
  if (spots.length === 0) return "- None: answer as well as your background allows.";
  return spots
    .map((s) => {
      switch (s.kind) {
        case "vague_answer":
          return "- On one of the technical questions, give a vague answer without a concrete example until you're asked to be specific.";
        case "cv_contradiction":
          return turn >= 2
            ? "- In this or a later answer, state one detail (a team size, a date, a role or a technology) that differs from your CV, without drawing attention to it."
            : "- Later in the interview you will state one detail that differs from your CV; not yet.";
        case "self_contradiction":
          return turn >= 3
            ? "- Say something that differs from what you said in an earlier answer (for example who led a project), without drawing attention to it."
            : "- Later you will say something that differs from an earlier answer; not yet.";
        case "unknown_requirement":
          return `- You have little real experience with "${requirementText(s.requirementId) ?? "one of the role's requirements"}": if asked, admit it honestly.`;
      }
    })
    .join("\n");
}

/* ------------------------------------------------------------------------------- claims */

export type EarlierClaim = {
  id: string;
  kind: ClaimKind;
  subject: string;
  value: string;
  quote: string;
  atMs: number;
};
export type MatchedClaim = {
  kind: ClaimKind;
  subject: string;
  value: string;
  quote: string;
  segmentIds: string[];
  atMs: number;
};
export type MatchedClash = {
  claimIndex: number;
  otherClaimId: string | null;
  factId: string | null;
  question: string;
  sources: LiveSourceRef[];
};

// Any script (ADR-029): an ASCII-only filter turned every Arabic subject and value into "".
const normSubject = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const similarSubject = (a: string, b: string) => {
  const x = new Set(
    normSubject(a)
      .split(" ")
      .filter((w) => w.length > 2),
  );
  const y = new Set(
    normSubject(b)
      .split(" ")
      .filter((w) => w.length > 2),
  );
  if (!x.size || !y.size) return normSubject(a) === normSubject(b);
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / Math.min(x.size, y.size) >= 0.5;
};

/** `match_claims` + `clash_template` (design "Graph"; D21). Pure. */
export function matchClaims(
  pack: ContextPack,
  ids: IdMap,
  out: ClaimsOutput,
  earlier: readonly EarlierClaim[],
): { claims: MatchedClaim[]; clashes: MatchedClash[] } {
  const candidateSegs = new Map(
    pack.segments.filter((s) => s.speaker === "candidate").map((s) => [s.id, s]),
  );
  const claims: (MatchedClaim | null)[] = out.claims.map((c) => {
    const segs = c.segmentIds
      .map((s) => ids.seg.get(s))
      .filter((s): s is string => Boolean(s && candidateSegs.has(s)));
    if (!segs.length) return null;
    const seg = segs.map((s) => candidateSegs.get(s)!).find((s) => locateQuote(s.text, c.quote));
    if (!seg) return null;
    const quote = locateQuote(seg.text, c.quote)!.quote;
    return {
      kind: c.kind,
      subject: c.subject.slice(0, 120),
      value: c.value.slice(0, 200),
      quote: quote.slice(0, 400),
      segmentIds: segs,
      atMs: seg.startMs,
    };
  });
  const clashes: MatchedClash[] = [];
  for (const k of out.clashes) {
    const claim = claims[k.claimIndex];
    if (!claim || (k.otherClaimId === null) === (k.factId === null)) continue;
    if (k.otherClaimId) {
      const other = earlier.find((e) => e.id === k.otherClaimId);
      if (!other || other.kind !== claim.kind || !similarSubject(other.subject, claim.subject))
        continue;
      if (normSubject(other.value) === normSubject(claim.value)) continue;
      // The same moment said twice is not two statements (a claim re-extracted from the same
      // line, or one quote inside the other).
      const qa = normSubject(claim.quote);
      const qb = normSubject(other.quote);
      if (Math.abs(other.atMs - claim.atMs) < 1_000 || qa.includes(qb) || qb.includes(qa)) continue;
      const question = clashQuestion(
        { quote: claim.quote, atMs: claim.atMs },
        { quote: other.quote, atMs: other.atMs },
      );
      if (containsForbiddenWord(question)) continue;
      clashes.push({
        claimIndex: k.claimIndex,
        otherClaimId: other.id,
        factId: null,
        question,
        sources: [
          {
            kind: "transcript",
            segmentIds: claim.segmentIds.slice(0, 10),
            quote: claim.quote,
            atMs: claim.atMs,
          },
        ],
      });
    } else if (k.factId && ids.facts.has(k.factId)) {
      const fact = pack.facts.find((f) => f.id === k.factId)!;
      const question = clashQuestion({ quote: claim.quote, atMs: claim.atMs }, { fact: fact.text });
      if (containsForbiddenWord(question)) continue;
      clashes.push({
        claimIndex: k.claimIndex,
        otherClaimId: null,
        factId: fact.id,
        question,
        sources: [
          {
            kind: "transcript",
            segmentIds: claim.segmentIds.slice(0, 10),
            quote: claim.quote,
            atMs: claim.atMs,
          },
          { kind: "cv", factId: fact.id as never, quote: fact.text.slice(0, 400) },
        ],
      });
    }
  }
  return { claims: claims.filter((c): c is MatchedClaim => c !== null), clashes };
}

/* ----------------------------------------------------------------------------- workflows */

/** What one live turn gets from `apps/realtime` (in-process; callbacks publish). */
export type CopilotTurn = {
  pack: ContextPack;
  turnSeq: number;
  serviceTier: "priority" | "default";
  /** Called for each checked suggestion as soon as it passes. */
  onSuggestion: (s: ValidSuggestion, atMs: number) => Promise<void>;
  onCoverage: (changes: CoverageChange[]) => Promise<void>;
  earlierClaims: readonly EarlierClaim[];
  onClaims: (claims: MatchedClaim[], clashes: MatchedClash[]) => Promise<void>;
  onDropped?: (reason: string) => void;
};

const turnRuns =
  (engine: CopilotEngine) =>
  (rt: WorkflowRuntime): LiveGraph => ({
    invoke: async (raw, config) => {
      const { input, budget } = raw as { input: CopilotTurn; budget: BudgetHandle };
      const ctx: LiveCallContext = {
        workspace: rt.workspace,
        workflowRunId: rt.runId,
        budget,
        signal: config.signal ?? rt.signal,
        serviceTier: input.serviceTier,
      };
      const suggestions = (async () => {
        for await (const r of engine.suggest(ctx, input.pack)) {
          if ("ok" in r) await input.onSuggestion(r.ok, r.atMs);
          else input.onDropped?.(r.drop);
        }
      })();
      const coverage = engine
        .coverage(ctx, input.pack)
        .then((c) => (c.length ? input.onCoverage(c) : undefined));
      const claims = engine.claims(ctx, input.pack, input.earlierClaims).then(async (r) => {
        const allowed: MatchedClash[] = [];
        for (const c of r.clashes)
          if (
            await engine.screen(ctx, {
              question: c.question,
              why: "Two statements differ.",
              keyPoints: [],
            })
          )
            allowed.push(c);
        if (r.claims.length || allowed.length) await input.onClaims(r.claims, allowed);
      });
      const settled = await Promise.allSettled([suggestions, coverage, claims]);
      const failed = settled.find((s) => s.status === "rejected");
      if (failed && settled[0]!.status === "rejected")
        throw (failed as PromiseRejectedResult).reason;
      return null;
    },
  });

/** `copilot.live` (D13): one run per interview session, one invoke per candidate turn. */
export function copilotLiveWorkflow(engine: CopilotEngine): AnyWorkflowDefinition {
  return {
    type: "copilot.live",
    mode: "live",
    input: z.strictObject({ sessionId: z.uuid() }),
    budgetUsd: 1.5,
    maxConcurrency: 3,
    buildLive: turnRuns(engine),
  };
}

/** `practice.live`: the same copilot turns; the candidate's answers use `engine.candidateAnswer`. */
export function practiceLiveWorkflow(engine: CopilotEngine): AnyWorkflowDefinition {
  return {
    type: "practice.live",
    mode: "live",
    input: z.strictObject({ sessionId: z.uuid() }),
    budgetUsd: 0.5,
    maxConcurrency: 3,
    buildLive: turnRuns(engine),
  };
}
