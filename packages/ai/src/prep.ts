/**
 * `@ii/ai/prep`: the pure plan functions the web app shares with the prep workflow (spec 05
 * Req 8.5, 13.4): the merge rule and template questions. Loads neither the OpenAI SDK nor
 * LangGraph (a unit test proves it).
 */
export {
  mergePlanItems,
  sourceKey,
  type MergeExistingItem,
  type MergeIncomingItem,
  type MergeOptions,
  type MergeResult,
} from "./workflows/interview-prep-merge";
export {
  buildTemplateQuestions,
  type TemplateCompetency,
  type TemplateInput,
  type TemplateQuestion,
  type TemplateRequirement,
  type TemplateResult,
} from "./workflows/interview-prep-templates";
