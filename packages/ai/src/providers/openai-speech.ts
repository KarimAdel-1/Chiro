import OpenAI from "openai";
import type { SpeechProvider, SpeechRequest } from "./speech";
import { ProviderError } from "./types";

/**
 * OpenAI text-to-speech (ai-sdk.md "text-to-speech"): `client.audio.speech.create` with
 * `response_format: "pcm"`, streamed from the response body as it arrives.
 */
export class OpenAiSpeechProvider implements SpeechProvider {
  readonly name = "openai";
  private readonly client: OpenAI;

  constructor(opts: { apiKey: string; timeoutMs?: number }) {
    this.client = new OpenAI({
      apiKey: opts.apiKey,
      maxRetries: 0,
      timeout: opts.timeoutMs ?? 30_000,
    });
  }

  async *speak(req: SpeechRequest, signal: AbortSignal): AsyncIterable<Uint8Array> {
    let res: Response;
    try {
      res = await this.client.audio.speech.create(
        {
          model: req.model,
          voice: req.voice,
          input: req.input,
          ...(req.instructions ? { instructions: req.instructions } : {}),
          response_format: "pcm",
        },
        { signal },
      );
    } catch (err) {
      if (signal.aborted) throw new ProviderError("aborted");
      const status = (err as { status?: number }).status;
      const kind = status === 429 ? "rate_limit" : status && status >= 500 ? "server" : "other";
      throw new ProviderError(kind, status);
    }
    if (!res.body) throw new ProviderError("other");
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        if (value?.byteLength) yield value;
      }
    } finally {
      reader.releaseLock();
    }
  }
}
