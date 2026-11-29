/**
 * `@ii/ai/stt` (spec 06 design "AI modes"): realtime transcription client secrets for the token
 * routes. A light entry: the OpenAI SDK loads only in live mode, through a lazy import, so the
 * web app never loads the gateway, prompts or graphs.
 */

export type SttChannel = "mic" | "system" | "browser";

export type SttToken = {
  token: string;
  expiresAt: Date;
  model: string;
  /** "fake" tokens open no provider connection (AI_FAKE=1). */
  mode: "live" | "fake";
};

export interface SttTokenMinter {
  /** One short-lived secret for one channel. Carries no prompt or candidate content. */
  mint(req: {
    channel: SttChannel;
    /** ADR-029/032: the languages spoken. */
    languages?: string[];
    /** ADR-032: the role's tools and skills. */
    keywords?: string[];
    /** ADR-032: in person, one microphone in the room. */
    farField?: boolean;
  }): Promise<SttToken>;
}

/** Client secrets live at most 10 minutes; clients renew before expiry (Req 7). */
export const STT_TOKEN_SECONDS = 600;

export class FakeSttTokenMinter implements SttTokenMinter {
  readonly minted: { channel: SttChannel }[] = [];

  async mint(req: { channel: SttChannel }): Promise<SttToken> {
    this.minted.push({ channel: req.channel });
    return {
      token: `fake_${req.channel}_${this.minted.length}`,
      expiresAt: new Date(Date.now() + STT_TOKEN_SECONDS * 1000),
      model: "fake-transcribe",
      mode: "fake",
    };
  }
}

class OpenAiSttTokenMinter implements SttTokenMinter {
  constructor(private readonly opts: { apiKey: string; model: string }) {}

  async mint(req: {
    channel: SttChannel;
    languages?: string[];
    keywords?: string[];
    farField?: boolean;
  }): Promise<SttToken> {
    const { mintTranscriptionSecret } = await import("./providers/openai-stt");
    const { token, expiresAt } = await mintTranscriptionSecret({
      apiKey: this.opts.apiKey,
      model: this.opts.model,
      seconds: STT_TOKEN_SECONDS,
      languages: req.languages,
      keywords: req.keywords,
      farField: req.farField,
    });
    return { token, expiresAt, model: this.opts.model, mode: "live" };
  }
}

/**
 * The minter for this process: fake with `AI_FAKE=1`, OpenAI when AI is live and a model is set,
 * otherwise null (the routes answer AI_NOT_CONFIGURED).
 */
export function loadSttTokenMinter(env: {
  OPENAI_API_KEY?: string;
  AI_DISABLED?: "1";
  AI_FAKE?: "1";
  STT_MODEL_REALTIME?: string;
}): SttTokenMinter | null {
  if (env.AI_FAKE === "1") return new FakeSttTokenMinter();
  if (!env.OPENAI_API_KEY || env.AI_DISABLED === "1" || !env.STT_MODEL_REALTIME) return null;
  return new OpenAiSttTokenMinter({ apiKey: env.OPENAI_API_KEY, model: env.STT_MODEL_REALTIME });
}
