import { ProviderError } from "./types";

/**
 * File transcription (ADR-032): the recording, after the interview, in pieces cut at pauses.
 * A whole piece at once gives the model the context live transcription never has, so the text
 * keeps every word, the English terms in an Arabic sentence, and the punctuation.
 */
export type TranscribeRequest = {
  model: string;
  /** 16 kHz mono 16-bit WAV. */
  audio: Uint8Array;
  /** Possible languages (ISO 639-1), e.g. ["ar", "en"] for a code-switched interview. */
  languages?: string[];
  /** Words the model should expect: the role's skills and tools. */
  keywords?: string[];
};

export interface FileTranscriber {
  readonly name: string;
  transcribe(req: TranscribeRequest, signal: AbortSignal): Promise<{ text: string }>;
}

/** Fake transcription for tests and `AI_FAKE=1`: a fixed line per piece, or a scripted text. */
export class FakeFileTranscriber implements FileTranscriber {
  readonly name = "fake";
  readonly calls: TranscribeRequest[] = [];

  constructor(private readonly opts: { texts?: string[]; fail?: boolean } = {}) {}

  async transcribe(req: TranscribeRequest): Promise<{ text: string }> {
    this.calls.push(req);
    if (this.opts.fail) throw new ProviderError("server", 503);
    const i = this.calls.length - 1;
    return { text: this.opts.texts?.[i] ?? `Piece ${i + 1}.` };
  }
}
