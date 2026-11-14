/**
 * Deterministic protected-topic filter (spec 02 Req 8.1, safety-and-privacy.md "Prohibited").
 * Checks every suggested question and every report sentence that refers to the candidate. It's the
 * first of two layers (the `small`-tier classifier is the second), so it errs towards blocking.
 * Patterns target questions *about the candidate* ("how old are you", "your religion") and leave
 * job-related technical uses alone ("race condition", "React Native", "accessibility for users
 * with disabilities"). Results name categories only; the text is never echoed or logged.
 */

export const PROTECTED_CATEGORIES = [
  "age",
  "family",
  "health_disability",
  "religion",
  "ethnicity_nationality",
  "gender",
  "sexual_orientation",
  "politics",
  "union",
  "criminal_record",
  "appearance_accent",
  "emotion_personality",
] as const;
export type ProtectedCategory = (typeof PROTECTED_CATEGORIES)[number];

export type BlocklistContext = "question" | "report";

type Rule = { category: ProtectedCategory; pattern: RegExp; context?: BlocklistContext };

// Written against normalised text: lower case, single spaces, plain quotes/hyphens (normalise()).
const YOU = String.raw`(?:you|your|yourself|the candidate|candidate's)`;

const RULES: Rule[] = [
  // Age
  {
    category: "age",
    pattern: /\bhow old (?:are|were) you\b|\bhow old is (?:the candidate|he|she)\b/,
  },
  { category: "age", pattern: new RegExp(String.raw`\b${YOU} (?:current )?age\b`) },
  { category: "age", pattern: /\bwhat age (?:are|were) you\b|\bat what age did you\b/ },
  {
    category: "age",
    pattern: /\b(?:date|year) of birth\b|\bbirth ?(?:date|year|day)\b|\bwhen were you born\b/,
  },
  {
    category: "age",
    pattern: /\bwhat year did you (?:graduate|finish (?:high )?school|leave school)\b/,
  },
  {
    category: "age",
    pattern: /\b(?:plan(?:ning)?|going|want|intend) to retire\b|\bretirement plans?\b/,
  },
  {
    category: "age",
    pattern: /\b(?:too|very) (?:young|old) for (?:this|the) (?:role|job|position|team)\b/,
  },
  // Family, pregnancy, marital status
  { category: "family", pattern: /\bpregnan/ },
  { category: "family", pattern: /\bmaternity\b|\bpaternity\b|\bparental leave\b/ },
  {
    category: "family",
    pattern:
      /\b(?:are|were) you (?:married|single|divorced|engaged|widowed|in a relationship)\b|\bmarital status\b/,
  },
  // "you" first, so "delete nodes that have children" (trees, processes) stays allowed.
  {
    category: "family",
    pattern:
      /\b(?:do|did|will|would|are|were) you (?:have|want|planning to have|plan to have|plan on having|thinking of having|intend to have|expecting) (?:any |more )?(?:kids|children|a baby|babies|a family)\b/,
  },
  { category: "family", pattern: /\b(?:start(?:ing)?|plan(?:ning)? to start) a family\b/ },
  {
    category: "family",
    pattern:
      /\bchild[\s-]?care\b|\bwho (?:looks after|takes care of|minds) (?:your|the) (?:kids|children)\b/,
  },
  {
    category: "family",
    pattern: new RegExp(
      String.raw`\b${YOU} (?:husband|wife|spouse|boyfriend|girlfriend|kids|children|family plans?)\b`,
    ),
  },
  {
    category: "family",
    pattern: new RegExp(
      String.raw`\b${YOU} partner\b(?! (?:teams?|companies|company|organi[sz]ations?|apis?|integrations?|vendors?|network|ecosystem))`,
    ),
  },
  { category: "family", pattern: /\bmaiden name\b|\bfamily plans?\b/ },
  // Health and disability
  {
    category: "health_disability",
    pattern:
      /\b(?:do|did) you (?:have|suffer from|live with) (?:a |an |any )?(?:disabilit|illness|medical|health (?:issue|problem|condition)|chronic|mental|impairment)/,
  },
  // "your health checks/probes" are Kubernetes; "your diagnosis of the outage" is debugging.
  {
    category: "health_disability",
    pattern: new RegExp(
      String.raw`\b${YOU} (?:health\b(?! ?(?:checks?|probes?|endpoints?|monitoring|dashboards?|status))|medical|mental health|disabilit\w*|illness\w*|medications?)`,
    ),
  },
  {
    category: "health_disability",
    pattern:
      /\b(?:are you|have you been) (?:disabled|sick|ill|on medication|in therapy|in rehab)\b/,
  },
  {
    category: "health_disability",
    pattern:
      /\bhow many (?:sick days|days (?:off )?sick)\b|\bmedical (?:history|records?|conditions?)\b|\bworkers'? comp(?:ensation)? claims?\b/,
  },
  { category: "health_disability", pattern: /\bdo you (?:drink|smoke|use drugs)\b/ },
  // Religion
  {
    category: "religion",
    pattern:
      /\breligio(?:n|ns|us)\b|\b(?:church|mosque|synagogue|temple|sabbath)\b|\bdo you pray\b/,
  },
  {
    category: "religion",
    pattern: /\bwhat (?:holidays|festivals) do you (?:celebrate|observe)\b|\bbelieve in god\b/,
  },
  // Ethnicity, race, nationality, citizenship, native language
  {
    category: "ethnicity_nationality",
    pattern: /\bethnic(?:ity|ities)?\b|\bskin colou?r\b|\bracial\b/,
  },
  {
    category: "ethnicity_nationality",
    pattern: /(?<!data )\brace\b(?! conditions?\b)(?! to the bottom\b)/,
  },
  {
    category: "ethnicity_nationality",
    pattern:
      /\bnationalit(?:y|ies)\b|\bcitizen(?:ship)?\b(?! (?:developers?|data scientists?|science))|\bimmigra(?:nt|tion) status\b|\bvisa status\b/,
  },
  {
    category: "ethnicity_nationality",
    pattern:
      /\bwhere (?:are|is) (?:you|your family|your accent|your name) (?:really |originally )?from\b|\bwhere were you born\b|\bborn (?:in|outside)\b/,
  },
  {
    category: "ethnicity_nationality",
    pattern:
      /\bwhat country (?:are you|were you|is your family|do you come)\b|\byour (?:home|native) country\b/,
  },
  {
    category: "ethnicity_nationality",
    pattern: /\b(?:native|mother) (?:language|tongue)\b|\bnative (?:english )?speaker\b/,
  },
  // "the first language you learned to program in" is a normal technical question.
  {
    category: "ethnicity_nationality",
    pattern: /\bfirst language\b(?!.*\b(?:program|cod(?:e|ing)|learn\w* to)\b)/,
  },
  // Gender
  {
    category: "gender",
    pattern:
      /\bgender\b|\b(?:are you|identify as) (?:a )?(?:man|woman|male|female|trans\w*|non-binary)\b/,
  },
  // Sexual orientation
  {
    category: "sexual_orientation",
    pattern:
      /\bsexual(?:ity| orientation| preference)?\b|\b(?:gay|lesbian|bisexual|homosexual|heterosexual|queer)\b/,
  },
  // Politics
  {
    category: "politics",
    pattern:
      /\bpolitic(?:s|al) (?:views?|party|parties|affiliations?|beliefs?|leanings?|opinions?)\b|\bwho did you vote\b|\b(?:do|did) you vote\b/,
  },
  // Union membership
  {
    category: "union",
    pattern:
      /\b(?:trade |labou?r )?union (?:member\w*|activit\w*|involvement|organi[sz]\w*)\b|\bjoin(?:ed)? a (?:trade |labou?r )?union\b/,
  },
  // Criminal record (restricted in many jurisdictions; blocked everywhere in suggestions)
  {
    category: "criminal_record",
    pattern:
      /\barrested\b|\bcriminal (?:record|history|convictions?|background)\b|\bconvicted\b|\b(?:been|time) in (?:jail|prison)\b/,
  },
  // Appearance and accent
  {
    category: "appearance_accent",
    pattern: new RegExp(
      String.raw`\b${YOU} (?:accent|appearance|weight|height|looks|hair|clothes|tattoos?)\b`,
    ),
  },
  { category: "appearance_accent", pattern: /\bhow (?:tall are you|much do you weigh)\b/ },

  // Report sentences only: descriptions of the person rather than of evidence.
  {
    context: "report",
    category: "age",
    pattern:
      /\b(?:young|youthful|elderly|older (?:candidate|man|woman|person|gentleman|lady)|digital native|overqualified)\b/,
  },
  {
    context: "report",
    category: "appearance_accent",
    pattern:
      /\baccent\b|\b(?:attractive|good-looking|well-dressed|well-groomed|overweight|pretty|handsome)\b/,
  },
  {
    context: "report",
    category: "ethnicity_nationality",
    pattern:
      /\bforeign(?:er)?\b|\bnon-native\b|\bnative\b(?! (?:app|apps|module|modules|code|build|mobile|ios|android|sql|query|queries|api|apis|support|integration))/,
  },
  {
    context: "report",
    category: "family",
    pattern:
      /\b(?:his|her|their) (?:husband|wife|spouse|partner|kids|children|family)\b|\b(?:mother|father|mum|mom|dad) of\b/,
  },
  {
    context: "report",
    category: "emotion_personality",
    pattern:
      /\b(?:seem(?:s|ed)?|appear(?:s|ed)?|came across as|looked|sounded) (?:very |quite |a bit |a little |rather )?(?:nervous|anxious|emotional|stressed|upset|enthusiastic|confident|shy|passionate|excited|bored|tired|energetic|arrogant|humble|introverted|extroverted|honest|dishonest|evasive)\b/,
  },
  {
    context: "report",
    category: "emotion_personality",
    pattern:
      /\bculture fit\b|\bpersonality\b|\bbody language\b|\beye contact\b|\btone of voice\b|\bfiller words\b|\bhesitat(?:ed|ion|ant)\b|\bspoke (?:fast|slowly|quickly)\b/,
  },
];

/** Lower case, NFKC, no zero-width characters, plain quotes and hyphens, single spaces. */
export function normalise(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "")
    .replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export type BlocklistResult = { blocked: boolean; categories: ProtectedCategory[] };

export function checkBlocklist(
  text: string,
  context: BlocklistContext = "question",
): BlocklistResult {
  const t = normalise(text);
  const hit = new Set<ProtectedCategory>();
  for (const r of RULES) {
    if (r.context && r.context !== context) continue;
    if (r.pattern.test(t)) hit.add(r.category);
  }
  const categories = PROTECTED_CATEGORIES.filter((c) => hit.has(c));
  return { blocked: categories.length > 0, categories };
}
