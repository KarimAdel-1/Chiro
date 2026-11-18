/**
 * `@ii/ai/assessment`: the pure helpers the web app shares with the analysis workflow (spec 03):
 * the fixed neutral wording of points to clarify and time formatting. Loads neither the OpenAI
 * SDK nor LangGraph.
 */
export { clarifyClashText, clarifyCvText, comparisonHash, mmss } from "./workflows/assessment-core";
