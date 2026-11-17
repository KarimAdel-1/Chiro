/**
 * One copilot generation at a time per session (spec 06 design "Turn flow"): starting a new
 * one aborts the one before, and pausing or ending aborts the current one. Results of an aborted
 * generation are dropped by its owner checking `signal.aborted`.
 */
export class GenerationSlot {
  private current: AbortController | null = null;

  /** Aborts the running generation, if any, and returns the new one's signal. */
  start(): AbortSignal {
    this.current?.abort();
    const c = new AbortController();
    this.current = c;
    return c.signal;
  }

  /** Aborts the running generation (pause, end). */
  stop(): void {
    this.current?.abort();
    this.current = null;
  }
}
