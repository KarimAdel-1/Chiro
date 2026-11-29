/**
 * @ii/ai: the AI engine every AI feature uses (spec 02). Callers use the gateway with a tier;
 * the OpenAI SDK is only imported by `providers/` (lint rule).
 */
import { fileURLToPath } from "node:url";

/** The versioned prompt files (`prompts/<id>/v<N>.md`), for `loadPromptRegistry`. */
export const PROMPTS_DIR = fileURLToPath(new URL("../prompts", import.meta.url));

export * from "./config/models";
export * from "./config/prices";
export * from "./errors";
export * from "./providers/types";
export { OpenAiProvider } from "./providers/openai";
export * from "./gateway/budget";
export * from "./gateway/cost";
export * from "./gateway/gateway";
export * from "./gateway/ledger";
export * from "./gateway/router";
export { inSpan, type SpanAttributes, type SpanName } from "./observability/tracing";
export * from "./registry/agents";
export * from "./registry/prompts";
export * from "./registry/tools";
export * from "./safety/untrusted";
export * from "./runtime/executor";
export * from "./safety/blocklist";
export * from "./safety/classifier";
export * from "./safety/grounding";
export * from "./runtime/checkpointer";
export * from "./runtime/nodes";
export * from "./runtime/runner";
export * from "./rag/chunk";
export * from "./rag/rrf";
export * from "./rag/ingest";
export * from "./rag/retrieve";
export * from "./observability/setup";
export * from "./safety/locate";
export * from "./workflows/specs";
export * from "./workflows/rubric-draft";
export * from "./workflows/cv-parse";
export * from "./workflows/interview-prep-validate";
export * from "./workflows/interview-prep";
export * from "./workflows/runtime";
export * from "./providers/speech";
export { OpenAiSpeechProvider } from "./providers/openai-speech";
export { FakeSpeechProvider } from "./providers/fake-speech";
export * from "./workflows/copilot-core";
export * from "./workflows/copilot-agents";
export * from "./workflows/cv-ocr";
export * from "./workflows/transcript-final";
export * from "./providers/transcriber";
export { OpenAiFileTranscriber } from "./providers/openai-transcriber";
export * from "./workflows/copilot-live";
export { createFakeLiveProvider } from "./providers/fake-live";
export * from "./workflows/practice-persona";
export * from "./workflows/assessment-agents";
export {
  chooseKeyPoints,
  clarifyClashText,
  clarifyCvText,
  comparisonHash,
  locateInFact,
  locateInSegments,
  pairQuestions,
  profileFactList,
  ratingTargets,
  renderTranscript,
  roleOf,
  transcriptLimitations,
  type CoreFact,
  type CoreSegment,
  type QaPair,
  type RatingTarget,
} from "./workflows/assessment-core";
export { assessmentWorkflow } from "./workflows/assessment";
export { comparisonWorkflow, type ComparisonSummaryView } from "./workflows/assessment-compare";
