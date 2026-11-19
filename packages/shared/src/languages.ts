/**
 * Interview languages (ADR-029): the language a role's interviews are held in, and the language
 * the AI writes in for that role (plan questions, live suggestions, the practice candidate,
 * verdicts and the report). The app's own screens stay in English. Quotes are never translated.
 */

export const INTERVIEW_LANGUAGES = ["en", "ar", "es", "fr", "de", "pt", "it", "nl"] as const;
export type InterviewLanguage = (typeof INTERVIEW_LANGUAGES)[number];

export const DEFAULT_INTERVIEW_LANGUAGE: InterviewLanguage = "en";

/** English name (what prompts and the UI use) and the language's own name. */
export const LANGUAGE_NAMES: Record<InterviewLanguage, { english: string; native: string }> = {
  en: { english: "English", native: "English" },
  ar: { english: "Arabic", native: "العربية" },
  es: { english: "Spanish", native: "Español" },
  fr: { english: "French", native: "Français" },
  de: { english: "German", native: "Deutsch" },
  pt: { english: "Portuguese", native: "Português" },
  it: { english: "Italian", native: "Italiano" },
  nl: { english: "Dutch", native: "Nederlands" },
};

export function isInterviewLanguage(v: unknown): v is InterviewLanguage {
  return typeof v === "string" && (INTERVIEW_LANGUAGES as readonly string[]).includes(v);
}

/** Right-to-left scripts, for `dir` on AI-written text. */
export const isRtl = (lang: InterviewLanguage) => lang === "ar";

/**
 * The fixed question the live copilot falls back to for an uncovered must-have (no model), per
 * language. `{r}` is the requirement's text as written in the role.
 */
export const FALLBACK_REQUIREMENT_QUESTION: Record<InterviewLanguage, string> = {
  en: "Can you walk me through your experience with {r}?",
  ar: "هل يمكنك أن تحدثني عن خبرتك في {r}؟",
  es: "¿Puede contarme su experiencia con {r}?",
  fr: "Pouvez-vous me parler de votre expérience avec {r} ?",
  de: "Können Sie mir Ihre Erfahrung mit {r} schildern?",
  pt: "Pode me contar sobre a sua experiência com {r}?",
  it: "Può parlarmi della sua esperienza con {r}?",
  nl: "Kunt u mij meenemen in uw ervaring met {r}?",
};
