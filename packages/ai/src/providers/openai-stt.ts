import OpenAI from "openai";
import { ProviderError } from "./types";

/**
 * The one module that mints realtime transcription client secrets (spec 06 design "AI modes",
 * ai-sdk.md "realtime transcription token"). The session config travels inside the secret; the
 * client only sends audio and commits. It never receives prompt or candidate content.
 */
export async function mintTranscriptionSecret(opts: {
  apiKey: string;
  model: string;
  seconds: number;
  /** ADR-029: the interview's language (ISO 639-1), a hint that improves accuracy. */
  language?: string;
}): Promise<{ token: string; expiresAt: Date }> {
  const client = new OpenAI({ apiKey: opts.apiKey, maxRetries: 1, timeout: 10_000 });
  try {
    const secret = await client.realtime.clientSecrets.create({
      expires_after: { anchor: "created_at", seconds: opts.seconds },
      session: {
        type: "transcription",
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24_000 },
            // No language given: the model detects what's spoken (ADR-029, work in the speaking
            // language). A hint is passed only when the caller insists on one.
            transcription: opts.language
              ? { model: opts.model, languages: [opts.language] }
              : { model: opts.model },
            // gpt-live-transcribe has no server VAD: the client commits after 500 ms of silence (D26).
            turn_detection: null,
            noise_reduction: { type: "near_field" },
          },
        },
      },
    });
    return { token: secret.value, expiresAt: new Date(secret.expires_at * 1000) };
  } catch (err) {
    const status = (err as { status?: number }).status;
    throw new ProviderError(status === 429 ? "rate_limit" : "server", status);
  }
}
