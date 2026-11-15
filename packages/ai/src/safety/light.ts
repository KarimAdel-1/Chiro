/**
 * `@ii/ai/safety`: the deterministic safety helpers the web app needs (spec 05 Req 6.6, 13.4)
 * without loading the OpenAI SDK, LangGraph or the classifier. Both source files import nothing.
 */
export {
  checkBlocklist,
  normalise,
  PROTECTED_CATEGORIES,
  type BlocklistContext,
  type BlocklistResult,
  type ProtectedCategory,
} from "./blocklist";
export { locateQuote, type Located } from "./locate";
