import {
  createAiRuntime,
  createFakeLiveProvider,
  FakeSpeechProvider,
  loadModelConfig,
  OpenAiProvider,
  OpenAiSpeechProvider,
  PROMPTS_DIR,
  type AiRuntime,
  type ModelConfig,
  type SpeechDeps,
} from "@ii/ai";
import type { Database } from "@ii/database";
import { aiMode } from "@ii/validation";
import type { RealtimeEnv } from "./env";

/**
 * The realtime service's AI (spec 06 design "AI modes"): `fake` with `AI_FAKE=1` (fixture-driven
 * providers, no network), `live` with a key, otherwise `off` (fallback questions only). Live runs
 * never enqueue jobs (D13), so `enqueue` is never called.
 */

const FAKE_MODELS: ModelConfig = {
  fast: { model: "gpt-6-luna", fallback: null },
  balanced: { model: "gpt-6-luna", fallback: null },
  advanced: { model: "gpt-6-luna", fallback: null },
  small: { model: "gpt-5-nano", fallback: null },
  embedding: { model: "text-embedding-3-small", fallback: null },
};

export function createRealtimeAi(
  db: Database,
  env: RealtimeEnv,
  source: Record<string, string | undefined> = process.env,
): { ai: AiRuntime | null; mode: "off" | "fake" | "live"; speechReady: boolean } {
  const mode = aiMode(env);
  const neverEnqueue = async () => {
    throw new Error("live runs are never queued");
  };
  if (mode === "fake") {
    const speech: SpeechDeps = {
      provider: new FakeSpeechProvider(),
      model: "fake",
      voice: "marin",
    };
    return {
      mode,
      speechReady: true,
      ai: createAiRuntime({
        db,
        provider: createFakeLiveProvider(),
        models: FAKE_MODELS,
        promptsDir: PROMPTS_DIR,
        enqueue: neverEnqueue,
        speech,
        liveServiceTier: env.LLM_LIVE_SERVICE_TIER,
      }),
    };
  }
  if (mode === "live" && env.OPENAI_API_KEY) {
    const speech: SpeechDeps | undefined =
      env.TTS_MODEL && env.TTS_VOICE
        ? {
            provider: new OpenAiSpeechProvider({ apiKey: env.OPENAI_API_KEY }),
            model: env.TTS_MODEL,
            voice: env.TTS_VOICE,
          }
        : undefined;
    return {
      mode,
      speechReady: Boolean(speech),
      ai: createAiRuntime({
        db,
        provider: new OpenAiProvider({ apiKey: env.OPENAI_API_KEY }),
        models: loadModelConfig(source),
        promptsDir: PROMPTS_DIR,
        enqueue: neverEnqueue,
        ...(speech ? { speech } : {}),
        liveServiceTier: env.LLM_LIVE_SERVICE_TIER,
      }),
    };
  }
  return { ai: null, mode: "off", speechReady: false };
}
