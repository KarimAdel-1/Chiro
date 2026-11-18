import type { TranscriptLine } from "@ii/ui/live";
import type { CoverageItem, SuggestionOut } from "@ii/validation/live";
import type { ServerMessage } from "@ii/validation/realtime";

/**
 * The live window's state as a pure reducer (spec 06 tasks 23, 25): the app's own transcript
 * pieces from main, plus the realtime service's suggestions, coverage and status. Kept pure so
 * it's unit-tested without Electron.
 */

export type TranscriptEvent =
  | {
      kind: "final";
      seq: number;
      channel: "mic" | "system";
      speaker: string;
      startMs: number;
      endMs: number;
      text: string;
    }
  | { kind: "partial"; channel: "mic" | "system"; text: string };

export type LiveState = {
  lines: TranscriptLine[];
  partial: { mic: string; system: string };
  suggestions: SuggestionOut[];
  coverage: CoverageItem[];
  status: string | null;
  ended: boolean;
};

export const initialLive: LiveState = {
  lines: [],
  partial: { mic: "", system: "" },
  suggestions: [],
  coverage: [],
  status: null,
  ended: false,
};

export type Names = { candidate: string; you: string };

function who(channel: "mic" | "system", speaker: string): TranscriptLine["who"] {
  if (channel === "system" || speaker === "candidate") return "candidate";
  if (speaker === "interviewer" || speaker === "mic") return "interviewer";
  return "other";
}

export function onTranscript(s: LiveState, e: TranscriptEvent, names: Names): LiveState {
  if (e.kind === "partial") return { ...s, partial: { ...s.partial, [e.channel]: e.text } };
  const w = who(e.channel, e.speaker);
  const line: TranscriptLine = {
    id: `seq-${e.seq}`,
    who: w,
    name: w === "candidate" ? names.candidate : w === "interviewer" ? names.you : "Speaker?",
    atMs: e.startMs,
    text: e.text,
    pending: e.speaker === "pending",
  };
  return {
    ...s,
    lines: [...s.lines.filter((l) => l.id !== line.id), line],
    partial: { ...s.partial, [e.channel]: "" },
  };
}

export function onServer(s: LiveState, m: ServerMessage, names?: Names): LiveState {
  switch (m.type) {
    case "session.joined":
      return {
        ...s,
        coverage: m.coverage,
        suggestions: m.suggestions,
        status:
          m.copilot === "ai_off"
            ? "AI is off: plan questions only."
            : m.copilot === "fallback_only"
              ? "Showing plan questions."
              : null,
      };
    case "segment.ack":
      return {
        ...s,
        lines: s.lines.map((l) => (l.id === `seq-${m.seq}` ? { ...l, id: m.segmentId } : l)),
      };
    case "transcript.updated":
      return {
        ...s,
        lines: s.lines.map((l) => {
          if (l.id !== m.segmentId) return l;
          const next = { ...l, text: m.text ?? l.text };
          if (!m.speaker) return next;
          // A corrected speaker (in person, or a fix by the interviewer).
          const w =
            m.speaker === "candidate"
              ? "candidate"
              : m.speaker === "interviewer"
                ? "interviewer"
                : "other";
          return {
            ...next,
            who: w,
            pending: m.speaker === "pending",
            name:
              w === "candidate"
                ? (names?.candidate ?? l.name)
                : w === "interviewer"
                  ? (names?.you ?? l.name)
                  : "Speaker?",
          };
        }),
      };
    case "suggestions.update":
    case "suggestions.append": {
      const known = new Set(s.suggestions.map((x) => x.id));
      return {
        ...s,
        suggestions: [...s.suggestions, ...m.items.filter((x) => !known.has(x.id))],
        status: null,
      };
    }
    case "suggestion.state":
      return {
        ...s,
        suggestions: s.suggestions.map((x) =>
          x.id === m.suggestionId ? { ...x, status: m.status } : x,
        ),
      };
    case "coverage.update":
      return { ...s, coverage: m.items };
    case "copilot.status":
      return { ...s, status: m.message || null };
    case "session.status":
      return m.status === "in_progress" ? s : { ...s, ended: true };
    default:
      return s;
  }
}

/** Start is enabled only when every check has passed (Req 9.5). */
export function canStart(opts: {
  mode: "video_call" | "in_person";
  checks: { mic: boolean; system?: boolean } | null;
  consent: "confirmed" | "declined" | null;
  screenShareWarning: boolean;
  warningAcknowledged: boolean;
}): boolean {
  const channelsOk = !!opts.checks?.mic && (opts.mode === "in_person" || !!opts.checks.system);
  return (
    channelsOk &&
    opts.consent === "confirmed" &&
    (!opts.screenShareWarning || opts.warningAcknowledged)
  );
}
