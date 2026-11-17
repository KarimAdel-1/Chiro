/**
 * Text-to-speech for practice interviews (spec 06 D19, ADR-025). Providers yield 24 kHz 16-bit
 * mono PCM parts as they arrive. Built-in voices only; never a voice cloned from a person.
 */
export type SpeechRequest = {
  model: string;
  voice: string;
  input: string;
  instructions?: string;
};

export interface SpeechProvider {
  readonly name: string;
  speak(req: SpeechRequest, signal: AbortSignal): AsyncIterable<Uint8Array>;
}

/** PCM format of every speech provider: 24 kHz, 16-bit, mono (2 bytes per sample). */
export const SPEECH_SAMPLE_RATE = 24_000;
export const pcmDurationMs = (bytes: number) => Math.round((bytes / 2 / SPEECH_SAMPLE_RATE) * 1000);
