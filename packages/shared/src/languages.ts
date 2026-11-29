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

/**
 * Common short words per Latin-script language, to tell which one is spoken. Words shared by
 * several of these languages ("a", "de", "en") are left out.
 */
const MARKERS: Record<Exclude<InterviewLanguage, "ar">, readonly string[]> = {
  en: "the and is was with that this have for you we it of to my our what how".split(" "),
  es: "el los las y es con que por para una del pero como muy fue cómo qué también".split(" "),
  fr: "le les et est avec que pour une des du pas nous vous je mais très été aussi".split(" "),
  de: "der die das und ist mit nicht ich wir sie ein eine auch für auf war wie haben".split(" "),
  pt: "o os e é com que não uma um para mas como foi também você nós muito isso".split(" "),
  it: "il gli e è con che non una per ma come sono anche molto questo stato abbiamo io".split(" "),
  nl: "het een en is met niet dat ik wij ze voor ook maar was hebben zijn hoe wat".split(" "),
};

/**
 * The language of some spoken text, or null when there's too little to tell (ADR-029 follow-up:
 * work in the language actually spoken). Arabic by script; Latin-script languages by their
 * common words, needing a clear lead. No model call.
 */
export function detectLanguage(text: string): InterviewLanguage | null {
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  if (letters.length < 20) return null;
  const arabic = letters.filter((c) => /\p{Script=Arabic}/u.test(c)).length;
  if (arabic / letters.length > 0.5) return "ar";
  const words = text
    .toLowerCase()
    .normalize("NFC")
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  if (words.length < 6) return null;
  const scores = Object.entries(MARKERS).map(([lang, list]) => {
    const set = new Set(list);
    return [lang as InterviewLanguage, words.filter((w) => set.has(w)).length] as const;
  });
  scores.sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  if (!best || best[1] < 2 || best[1] < (second?.[1] ?? 0) * 1.5) return null;
  return best[0];
}

/**
 * D37 (owner, 29 Nov 2026): the language the AI writes in for the interviewer (live suggestions,
 * the analysis). Arabic interviews are code-switched (the technical terms are English) and
 * interviewers read English faster, so Arabic speech gets English. Others are followed.
 */
export function aiWritingLanguage(spoken: InterviewLanguage): InterviewLanguage;
export function aiWritingLanguage(spoken: string): string;
export function aiWritingLanguage(spoken: string): string {
  return spoken === "ar" ? "en" : spoken;
}
