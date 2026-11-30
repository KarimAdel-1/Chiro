import type { WorkspaceContext } from "@ii/database";
import { z } from "zod";
import { isAiError } from "../errors";
import type { BudgetHandle } from "../gateway/budget";
import type { AiGateway } from "../gateway/gateway";
import type { AgentDefinition } from "../registry/agents";
import type { PromptRegistry } from "../registry/prompts";
import type {
  AnyWorkflowDefinition,
  LiveGraph,
  WorkflowRunner,
  WorkflowRuntime,
} from "../runtime/runner";

/**
 * The final transcript (ADR-032). Live transcription works on half-second turns as they
 * arrive, so a filler ("mm", "تمام") is often written in a random language, words in a
 * code-switched sentence get lost, and nothing is punctuated. After the interview the recording
 * is transcribed again in pieces of 20 to 45 seconds cut at pauses. Each piece has the context of
 * whole sentences, and the result is close to word for word.
 *
 * Who spoke: on a video call each channel is one person (microphone = interviewer, call audio =
 * candidate). In person (one microphone), the `transcript.turns` agent reads the pieces in order
 * with the whole conversation as context and marks where the speaker changes. The text itself
 * is never taken from the model: its turn boundaries are mapped back onto the transcribed text,
 * so no word is added, dropped or "corrected".
 */

export const TRANSCRIPT_TURNS = { id: "transcript.turns", version: 1 } as const;
export const TRANSCRIPT_FINAL_BUDGET_USD = 3;
/** Pieces per speaker-split call; the previous turns carry over as context. */
const TURN_BATCH = 12;
const MAX_TURNS_PER_PIECE = 12;

export type Speaker = "interviewer" | "candidate" | "pending";

export type RecordingPiece = {
  channel: "mic" | "system";
  startMs: number;
  endMs: number;
  /** 16 kHz mono 16-bit WAV. */
  audio: Uint8Array;
};

export type LiveLine = { startMs: number; endMs: number; speaker: string; text: string };

export type FinalTranscriptInput = {
  pieces: RecordingPiece[];
  captureMode: "in_person" | "video_call";
  roleTitle: string;
  languages: string[];
  keywords: string[];
  /** The live transcript with its labels: a hint for the in-person split, and the fallback text. */
  live: LiveLine[];
};

export type FinalSegment = {
  channel: "mic" | "system";
  startMs: number;
  endMs: number;
  speaker: Speaker;
  text: string;
};

export type FinalTranscriptOutput = {
  segments: FinalSegment[];
  /** Pieces whose transcription failed (their live lines were kept). */
  failedPieces: number;
  /** Pieces whose speaker split didn't hold and fell back to the live labels. */
  unsplitPieces: number;
  /** The first speaker-split call's error code, if one failed. */
  splitError?: string;
};

export const TurnsOutput = z.object({
  pieces: z
    .array(
      z.object({
        index: z.number().int().min(0),
        turns: z
          .array(
            z.object({
              speaker: z.enum(["interviewer", "candidate", "unsure"]),
              text: z.string().max(6_000),
            }),
          )
          .max(MAX_TURNS_PER_PIECE),
      }),
    )
    .max(TURN_BATCH),
});
export type TurnsOutput = z.infer<typeof TurnsOutput>;

export const transcriptTurnsAgent: AgentDefinition = {
  ...TRANSCRIPT_TURNS,
  description:
    "Splits an in-person interview transcript (one microphone) into interviewer and candidate turns.",
  // ADR-035: marking speaker changes in text is a simple task; checked on the Arabic interview.
  tier: "balanced",
  prompt: { id: "transcript.turns", version: 1 },
  input: z.object({ context: z.string(), previous: z.string(), pieces: z.string() }),
  output: TurnsOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 16_000, maxOutputTokens: 12_000, maxCostUsd: 0.4 },
  timeoutMs: 120_000,
  retry: { maxAttempts: 2 },
  permissions: [],
};

/* ------------------------------------------------------------------------------ pure helpers */

/** Letters and digits only: what "the same words" means when comparing texts. */
export const lettersOnly = (s: string) => s.replace(/[\p{P}\p{S}\p{Z}\s]+/gu, "").toLowerCase();

/**
 * Cut `original` where the model's turns change speaker. The model's text only says where each
 * turn ends (by how many letters it holds); the words always come from `original`. Returns null
 * when the model's turns hold a clearly different amount of text (it rewrote or dropped words),
 * so the caller falls back.
 */
export function mapTurns(
  original: string,
  turns: { speaker: Speaker; text: string }[],
): { speaker: Speaker; text: string }[] | null {
  const total = lettersOnly(original).length;
  if (total === 0) return [];
  const lengths = turns.map((t) => lettersOnly(t.text).length);
  const sum = lengths.reduce((a, b) => a + b, 0);
  if (sum === 0 || Math.abs(sum - total) / total > 0.12) return null;
  // The original's words, with where each ends and how many letters come before its end.
  const words: { end: number; start: number; key: string; lettersEnd: number }[] = [];
  let letters = 0;
  for (const m of original.matchAll(/\S+/g)) {
    letters += lettersOnly(m[0]).length;
    words.push({
      start: m.index,
      end: m.index + m[0].length,
      key: wordKey(m[0]),
      lettersEnd: letters,
    });
  }
  const out: { speaker: Speaker; text: string }[] = [];
  let fromWord = 0;
  let acc = 0;
  for (let k = 0; k < turns.length; k++) {
    acc += lengths[k]!;
    let toWord = words.length; // exclusive
    if (k < turns.length - 1) {
      // Where the letters say the turn ends, then the best cut near it: before a word that
      // starts the next turn, else after a sentence end, else right there.
      const target = Math.round((acc / sum) * total);
      let guess = words.findIndex((w) => w.lettersEnd >= target) + 1;
      if (guess <= 0) guess = words.length;
      const span = Math.max(3, Math.round(((lengths[k]! / sum) * words.length) / 4));
      const next = wordKey(turns[k + 1]!.text.trim().split(/\s+/)[0] ?? "");
      let best = guess;
      let bestScore = Infinity;
      for (
        let j = Math.max(fromWord + 1, guess - span);
        j <= Math.min(words.length - 1, guess + span);
        j++
      ) {
        const starts = next && words[j]!.key === next ? 0 : 2;
        const ends = /[.!?؟،,…]$/.test(original.slice(words[j - 1]!.start, words[j - 1]!.end))
          ? 0
          : 1;
        const score = (starts + ends) * 100 + Math.abs(j - guess);
        if (score < bestScore) {
          bestScore = score;
          best = j;
        }
      }
      toWord = bestScore < 300 ? best : guess;
    }
    if (toWord <= fromWord) continue;
    const text = original.slice(words[fromWord]!.start, words[toWord - 1]!.end).trim();
    fromWord = toWord;
    const last = out.at(-1);
    if (last && last.speaker === turns[k]!.speaker) last.text = `${last.text} ${text}`;
    else out.push({ speaker: turns[k]!.speaker, text });
  }
  return out;
}

/** A word for matching: letters only, the Arabic article and hamza forms folded. */
const wordKey = (w: string) =>
  lettersOnly(w)
    .replace(/^(ال|الـ)/u, "")
    .replace(/[أإآ]/gu, "ا")
    .replace(/ة$/u, "ه");

/**
 * True when a transcribed piece is mostly the keyword hints read back (three or more of them,
 * making up most of its words): a model's answer to near silence, not something anyone said.
 */
export function keywordEcho(text: string, keywords: readonly string[]): boolean {
  if (!keywords.length) return false;
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}+#.]+/u)
    .filter(Boolean);
  if (words.length < 3) return false;
  const vocab = new Set(keywords.flatMap((k) => k.toLowerCase().split(/[^\p{L}\p{N}+#.]+/u)));
  const hits = keywords.filter((k) => text.toLowerCase().includes(k.toLowerCase())).length;
  const inVocab = words.filter((w) => vocab.has(w.replace(/\.$/, ""))).length;
  return hits >= 3 && inVocab / words.length >= 0.6;
}

/** The live label most of a time range carried (by overlap), else pending. */
export function liveSpeaker(live: LiveLine[], startMs: number, endMs: number): Speaker {
  const by: Record<string, number> = {};
  for (const l of live) {
    const o = Math.min(endMs, l.endMs) - Math.max(startMs, l.startMs);
    if (o > 0 && (l.speaker === "interviewer" || l.speaker === "candidate"))
      by[l.speaker] = (by[l.speaker] ?? 0) + o;
  }
  const best = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
  return (best?.[0] as Speaker | undefined) ?? "pending";
}

/** Times within a piece, shared by text length (good enough to seek playback to a turn). */
export function timeTurns(
  piece: { startMs: number; endMs: number },
  turns: { speaker: Speaker; text: string }[],
): { startMs: number; endMs: number; speaker: Speaker; text: string }[] {
  const total = turns.reduce((n, t) => n + Math.max(1, t.text.length), 0);
  const span = piece.endMs - piece.startMs;
  let t = piece.startMs;
  return turns.map((x, i) => {
    const d = Math.round((Math.max(1, x.text.length) / total) * span);
    const startMs = t;
    const endMs = i === turns.length - 1 ? piece.endMs : Math.min(piece.endMs, t + d);
    t = endMs;
    return { ...x, startMs, endMs };
  });
}

const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/* ---------------------------------------------------------------------------------- the graph */

type Deps = { gateway: AiGateway; prompts: PromptRegistry };
type Call = {
  workspace: WorkspaceContext;
  workflowRunId: string | null;
  budget: BudgetHandle;
  signal: AbortSignal;
};

async function splitBatch(
  deps: Deps,
  call: Call,
  input: FinalTranscriptInput,
  batch: { index: number; piece: RecordingPiece; text: string }[],
  previous: { speaker: Speaker; text: string }[],
): Promise<Map<number, { speaker: Speaker; text: string }[]>> {
  const rendered = deps.prompts.render(TRANSCRIPT_TURNS.id, TRANSCRIPT_TURNS.version, {
    context: `Role: ${input.roleTitle || "not given"}. One microphone in the room: both voices are on it.`,
    previous: {
      id: "previous",
      text: previous.length
        ? previous.map((t) => `[${t.speaker}] ${t.text.slice(-400)}`).join("\n")
        : "(the interview starts here)",
    },
    pieces: {
      id: "pieces",
      text: batch
        .map(({ index, piece, text }) => {
          const hint = input.live
            .filter((l) => l.endMs > piece.startMs && l.startMs < piece.endMs)
            .map((l) => `    live [${l.speaker}] ${l.text.slice(0, 160)}`)
            .join("\n");
          return `<piece index="${index}" at="${mmss(piece.startMs)}">\n${text}\n</piece>${hint ? `\n  Live labels for this time (often wrong, words garbled):\n${hint}` : ""}`;
        })
        .join("\n\n"),
    },
  });
  const out = await deps.gateway.structured(
    {
      ...call,
      agent: TRANSCRIPT_TURNS,
      prompt: { id: rendered.id, version: rendered.version, hash: rendered.hash },
      timeoutMs: transcriptTurnsAgent.timeoutMs,
      retry: transcriptTurnsAgent.retry,
    },
    {
      tier: transcriptTurnsAgent.tier,
      instructions: rendered.instructions,
      messages: [
        { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
      ],
      schema: TurnsOutput,
      schemaName: "transcript_turns",
      maxOutputTokens: transcriptTurnsAgent.budget.maxOutputTokens,
    },
  );
  const map = new Map<number, { speaker: Speaker; text: string }[]>();
  for (const p of out.pieces)
    map.set(
      p.index,
      p.turns.map((t) => ({
        speaker: t.speaker === "unsure" ? "pending" : t.speaker,
        text: t.text,
      })),
    );
  return map;
}

/**
 * A piece's transcription is retried after these pauses before it counts as failed: the provider
 * sometimes refuses a burst of requests for a moment, and losing pieces to that would throw away
 * the whole final transcript (more than 30 % failed) for something a second later would fix.
 */
export const PIECE_RETRY_DELAYS_MS = [1_500, 4_000];

/** Runs `fn`, and again after each delay while it fails (never on a cancelled run or a spent budget). */
export async function withRetries<T>(fn: () => Promise<T>, delays: readonly number[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (isAiError(err, "RUN_CANCELLED") || isAiError(err, "BUDGET_EXCEEDED")) throw err;
      const wait = delays[attempt];
      if (wait === undefined) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

function finalGraph(deps: Deps) {
  return (rt: WorkflowRuntime): LiveGraph => ({
    invoke: async (raw, config) => {
      const { input, budget } = raw as { input: FinalTranscriptInput; budget: BudgetHandle };
      const call: Call = {
        workspace: rt.workspace,
        workflowRunId: rt.runId,
        budget,
        signal: config.signal ?? rt.signal,
      };
      // 1. Every piece, a few at a time. A piece that fails keeps its live lines.
      const texts = await Promise.all(
        input.pieces.map((piece) =>
          rt.limit(() =>
            withRetries(
              () =>
                deps.gateway.transcribe(
                  { ...call, agent: TRANSCRIPT_TURNS, prompt: null },
                  {
                    audio: piece.audio,
                    durationMs: piece.endMs - piece.startMs,
                    languages: input.languages,
                    keywords: input.keywords,
                  },
                ),
              PIECE_RETRY_DELAYS_MS,
            )
              // A near-silent piece can come back as the keyword list itself: not speech.
              .then((text) => (keywordEcho(text, input.keywords) ? null : text))
              .catch((err) => {
                if (isAiError(err, "RUN_CANCELLED") || isAiError(err, "BUDGET_EXCEEDED")) throw err;
                return null;
              }),
          ),
        ),
      );
      const failedPieces = texts.filter((t) => t === null).length;
      const segments: FinalSegment[] = [];
      let unsplitPieces = 0;
      let splitError: string | undefined;
      const liveFallback = (piece: RecordingPiece) =>
        input.live
          .filter((l) => l.startMs >= piece.startMs && l.startMs < piece.endMs && l.text.trim())
          .map((l) => ({
            channel: piece.channel,
            startMs: l.startMs,
            endMs: l.endMs,
            speaker: (["interviewer", "candidate"].includes(l.speaker)
              ? l.speaker
              : "pending") as Speaker,
            text: l.text.trim(),
          }));

      if (input.captureMode === "video_call") {
        // 2a. One person per channel.
        input.pieces.forEach((piece, i) => {
          const text = texts[i];
          if (text === null) return segments.push(...liveFallback(piece));
          if (!text) return;
          segments.push({
            channel: piece.channel,
            startMs: piece.startMs,
            endMs: piece.endMs,
            speaker: piece.channel === "mic" ? "interviewer" : "candidate",
            text,
          });
        });
      } else {
        // 2b. In person: the speaker split, in order, the previous turns carried as context.
        const order = input.pieces
          .map((piece, index) => ({ index, piece, text: texts[index] }))
          .sort((a, b) => a.piece.startMs - b.piece.startMs);
        const previous: { speaker: Speaker; text: string }[] = [];
        for (let i = 0; i < order.length; i += TURN_BATCH) {
          const batch = order.slice(i, i + TURN_BATCH);
          const ready = batch.filter((b): b is typeof b & { text: string } => Boolean(b.text));
          let split = new Map<number, { speaker: Speaker; text: string }[]>();
          if (ready.length)
            split = await splitBatch(deps, call, input, ready, previous.slice(-6)).catch((err) => {
              if (isAiError(err, "RUN_CANCELLED") || isAiError(err, "BUDGET_EXCEEDED")) throw err;
              splitError ??= isAiError(err) ? err.code : "error";
              return new Map();
            });
          for (const b of batch) {
            if (b.text === null) {
              segments.push(...liveFallback(b.piece));
              continue;
            }
            if (!b.text) continue;
            const proposed = split.get(b.index);
            let turns = proposed?.length ? mapTurns(b.text, proposed) : null;
            if (!turns) {
              unsplitPieces++;
              turns = [
                { speaker: liveSpeaker(input.live, b.piece.startMs, b.piece.endMs), text: b.text },
              ];
            }
            for (const t of timeTurns(b.piece, turns)) {
              segments.push({ channel: b.piece.channel, ...t });
              previous.push({ speaker: t.speaker, text: t.text });
            }
          }
        }
      }
      segments.sort((a, b) => a.startMs - b.startMs);
      return {
        segments,
        failedPieces,
        unsplitPieces,
        ...(splitError ? { splitError } : {}),
      } satisfies FinalTranscriptOutput;
    },
  });
}

/** `transcript.final`: a live-mode run (no job, no checkpoints), one invoke per session. */
export function transcriptFinalWorkflow(deps: Deps): AnyWorkflowDefinition {
  return {
    type: "transcript.final",
    mode: "live",
    input: z.strictObject({ sessionId: z.uuid() }),
    budgetUsd: TRANSCRIPT_FINAL_BUDGET_USD,
    maxConcurrency: 4,
    buildLive: finalGraph(deps),
  };
}

export type FinalTranscriptResult =
  ({ ok: true; costUsd: number } & FinalTranscriptOutput) | { ok: false; code: string };

/**
 * What a final transcript may cost: $0.25 plus $0.03 a minute of audio (transcription is
 * about $0.006 a minute; the speaker split takes the rest), at most the workflow's $3.
 * Measured: an 18-minute interview cost $0.19, a 12-minute one $0.13.
 */
export function transcriptBudgetUsd(pieces: readonly { startMs: number; endMs: number }[]): number {
  const minutes = pieces.reduce((n, p) => n + (p.endMs - p.startMs), 0) / 60_000;
  return Math.min(TRANSCRIPT_FINAL_BUDGET_USD, Math.round((0.25 + minutes * 0.03) * 100) / 100);
}

/** Start the run (budget and workspace limits checked), transcribe and split, finish the run. */
export async function finalTranscript(
  runner: WorkflowRunner,
  workspace: WorkspaceContext,
  sessionId: string,
  input: FinalTranscriptInput,
  signal: AbortSignal = new AbortController().signal,
): Promise<FinalTranscriptResult> {
  // The reservation follows the audio (transcription by the minute, plus the speaker split), so
  // a short interview doesn't hold back the workspace's daily allowance.
  const budgetUsd = transcriptBudgetUsd(input.pieces);
  let run;
  try {
    run = await runner.startLive(
      workspace,
      "transcript.final",
      { sessionId },
      { idempotencyKey: `transcript.final:${sessionId}:${Date.now()}`, budgetUsd },
    );
  } catch (err) {
    if (isAiError(err)) return { ok: false, code: err.code };
    throw err;
  }
  try {
    const out = (await run.invoke(input, signal, budgetUsd)) as FinalTranscriptOutput;
    const { actualCostUsd } = await run.finish("succeeded");
    return { ok: true, costUsd: actualCostUsd, ...out };
  } catch (err) {
    await run.finish("failed", isAiError(err) ? err.code : "error").catch(() => undefined);
    if (isAiError(err)) return { ok: false, code: err.code };
    throw err;
  }
}
