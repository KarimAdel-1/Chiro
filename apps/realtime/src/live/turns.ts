/**
 * Turn detection (spec 06 D8 revised, Req 15). A pure function of segments and a clock: a turn
 * ends on a speaker switch, or when the speaker's channel has been silent for `gapMs` as
 * measured by the client (`segment.final.silenceMs`). A new segment from the same speaker before
 * that joins the turn (the person kept talking); a piece sent while the speaker was talking again
 * (`silenceMs` 0) holds the turn open for the next piece. Turns under `minWords` words are ignored.
 * Timing and speaker roles only: no audio feature is ever used, and silence is never stored as a
 * signal about anyone.
 */

export type TurnRole = "interviewer" | "candidate" | "other";

export type TurnSegment = {
  segmentId: string;
  role: TurnRole;
  text: string;
  /** How long the channel had been silent when the final was sent (D8). */
  silenceMs: number;
};

export type Turn = {
  role: TurnRole;
  segmentIds: string[];
  words: number;
  reason: "gap" | "switch" | "flush";
};

export type Timers = {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
};

export const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export const MIN_TURN_WORDS = 4;
/** A piece sent mid-speech holds the turn open this long at most (D35). */
export const TURN_HOLD_MS = 6_000;

const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export class TurnController {
  private pending: { role: TurnRole; segmentIds: string[]; words: number } | null = null;
  private timer: unknown = null;

  constructor(
    private readonly opts: {
      gapMs: number;
      onTurn: (turn: Turn) => void;
      timers?: Timers;
      minWords?: number;
      /** How long a turn stays open after a piece sent while the speaker was talking. */
      holdMs?: number;
    },
  ) {}

  private get holdMs() {
    return this.opts.holdMs ?? TURN_HOLD_MS;
  }

  private get timers() {
    return this.opts.timers ?? realTimers;
  }

  push(seg: TurnSegment): void {
    if (this.pending && this.pending.role !== seg.role) this.end("switch");
    this.cancelTimer();
    if (!this.pending) this.pending = { role: seg.role, segmentIds: [], words: 0 };
    this.pending.segmentIds.push(seg.segmentId);
    this.pending.words += countWords(seg.text);
    // `silenceMs` 0: the speaker was talking again when this piece's final was sent, so the rest
    // of the answer is still coming (D35). Wait for that piece, up to `holdMs`, instead of ending
    // the turn in the middle of the answer.
    const wait = seg.silenceMs === 0 ? this.holdMs : this.opts.gapMs - seg.silenceMs;
    if (wait <= 0) this.end("gap");
    else this.timer = this.timers.set(() => this.end("gap"), wait);
  }

  /** End whatever is pending now (End pressed, typed practice turn). */
  flush(): void {
    if (this.pending) this.end("flush");
  }

  dispose(): void {
    this.cancelTimer();
    this.pending = null;
  }

  private cancelTimer() {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  private end(reason: Turn["reason"]) {
    this.cancelTimer();
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    if (p.words < (this.opts.minWords ?? MIN_TURN_WORDS)) return;
    this.opts.onTurn({ role: p.role, segmentIds: p.segmentIds, words: p.words, reason });
  }
}
