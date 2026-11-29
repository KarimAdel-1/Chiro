import OpenAI, { toFile } from "openai";
import type { FileTranscriber, TranscribeRequest } from "./transcriber";
import { ProviderError } from "./types";

/**
 * OpenAI file transcription (ADR-032): `client.audio.transcriptions.create`, JSON text. The
 * `languages` and `keywords` hints are passed only when the model supports them (gpt-transcribe).
 */
export class OpenAiFileTranscriber implements FileTranscriber {
  readonly name = "openai";
  private readonly client: OpenAI;

  constructor(opts: { apiKey: string; timeoutMs?: number }) {
    this.client = new OpenAI({
      apiKey: opts.apiKey,
      maxRetries: 0,
      timeout: opts.timeoutMs ?? 120_000,
    });
  }

  async transcribe(req: TranscribeRequest, signal: AbortSignal): Promise<{ text: string }> {
    const hints = req.model.startsWith("gpt-transcribe");
    try {
      const res = await this.client.audio.transcriptions.create(
        {
          file: await toFile(req.audio, "piece.wav", { type: "audio/wav" }),
          model: req.model,
          response_format: "json",
          ...(hints && req.languages?.length ? { languages: req.languages } : {}),
          ...(hints && req.keywords?.length ? { keywords: req.keywords } : {}),
          ...(!hints && req.languages?.length === 1 ? { language: req.languages[0] } : {}),
        },
        { signal },
      );
      return { text: (res as { text?: string }).text ?? "" };
    } catch (err) {
      if (signal.aborted) throw new ProviderError("aborted");
      const status = (err as { status?: number }).status;
      const kind = status === 429 ? "rate_limit" : status && status >= 500 ? "server" : "other";
      throw new ProviderError(kind, status);
    }
  }
}
