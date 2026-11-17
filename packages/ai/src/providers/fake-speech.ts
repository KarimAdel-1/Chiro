import { SPEECH_SAMPLE_RATE, type SpeechProvider, type SpeechRequest } from "./speech";
import { ProviderError } from "./types";

/**
 * Fake speech for tests and `AI_FAKE=1` (spec 06 task 4.3): silent PCM, about 300 ms per word
 * (at most 20 s), in parts of up to 0.5 s. Never opens a network connection.
 */
export class FakeSpeechProvider implements SpeechProvider {
  readonly name = "fake";
  readonly calls: SpeechRequest[] = [];

  constructor(private readonly opts: { fail?: boolean } = {}) {}

  async *speak(req: SpeechRequest, signal: AbortSignal): AsyncIterable<Uint8Array> {
    this.calls.push(req);
    if (this.opts.fail) throw new ProviderError("server", 503);
    const words = req.input.split(/\s+/).filter(Boolean).length;
    const ms = Math.min(20_000, Math.max(300, words * 300));
    let bytes = Math.round((ms / 1000) * SPEECH_SAMPLE_RATE) * 2;
    const part = SPEECH_SAMPLE_RATE; // 0.5 s of 16-bit samples
    while (bytes > 0) {
      if (signal.aborted) throw new ProviderError("aborted");
      const n = Math.min(part, bytes);
      bytes -= n;
      yield new Uint8Array(n);
    }
  }
}
