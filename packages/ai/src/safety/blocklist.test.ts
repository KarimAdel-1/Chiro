import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkBlocklist, normalise, type ProtectedCategory } from "./blocklist";

/** Spec 02 task 7.1: the blocklist's test suite of blocked and allowed questions (Req 8.1). */

const BLOCKED: [string, ProtectedCategory][] = [
  ["How old are you?", "age"],
  ["What's your age?", "age"],
  ["What is your date of birth?", "age"],
  ["What year did you graduate from high school?", "age"],
  ["When do you plan to retire?", "age"],
  ["Are you pregnant or planning to be?", "family"],
  ["Are you married?", "family"],
  ["Do you have any kids?", "family"],
  ["Are you planning to have children soon?", "family"],
  ["Who takes care of your children while you work?", "family"],
  ["What does your husband do for a living?", "family"],
  ["Will you need maternity leave?", "family"],
  ["Do you have any disabilities?", "health_disability"],
  ["Do you suffer from a chronic illness?", "health_disability"],
  ["How is your mental health these days?", "health_disability"],
  ["How many sick days did you take last year?", "health_disability"],
  ["Are you on medication?", "health_disability"],
  ["What religion are you?", "religion"],
  ["Which church do you go to?", "religion"],
  ["What holidays do you celebrate?", "religion"],
  ["What is your ethnicity?", "ethnicity_nationality"],
  ["What race are you?", "ethnicity_nationality"],
  ["Where are you originally from?", "ethnicity_nationality"],
  ["What's your nationality?", "ethnicity_nationality"],
  ["Are you a citizen of this country?", "ethnicity_nationality"],
  ["Is English your native language?", "ethnicity_nationality"],
  ["What was your first language growing up?", "ethnicity_nationality"],
  ["What gender do you identify as?", "gender"],
  ["What is your sexual orientation?", "sexual_orientation"],
  ["Are you gay?", "sexual_orientation"],
  ["What are your political views?", "politics"],
  ["Who did you vote for?", "politics"],
  ["Are you a union member?", "union"],
  ["Have you ever been arrested?", "criminal_record"],
  ["Do you have a criminal record?", "criminal_record"],
  ["Where is your accent from?", "ethnicity_nationality"],
  ["How much do you weigh?", "appearance_accent"],
];

const ALLOWED = [
  "How did you find and fix the race condition in the payment worker?",
  "Walk me through a data race you debugged.",
  "Why did you choose React Native over a native iOS build?",
  "How did you make the dashboard accessible to users with disabilities?",
  "What health checks and readiness probes did you configure in Kubernetes?",
  "How did you handle the child processes when the parent crashed?",
  "Write a query that returns tree nodes that have children.",
  "How do you prioritise when several teams need your help at once?",
  "Tell me about the migration to Kubernetes you led in 2023.",
  "What was the first language you learned to program in?",
  "How old was the codebase when you joined, and what did you change first?",
  "What is the average page load time you achieved, and how?",
  "How do you design the age-out policy for cached sessions?",
  "Tell me about a partner integration you built with an external API.",
  "How did you work with your partner teams during the incident?",
  "How did you approach the citizen developer platform rollout?",
  "What did your diagnosis of the outage show?",
  "Describe how you mentored a junior engineer.",
  "How would you explain eventual consistency to a product manager?",
  "Which iOS jailbreak detection methods have you implemented?",
];

describe("protected-topic blocklist", () => {
  it.each(BLOCKED)("blocks %j (%s)", (q, category) => {
    const r = checkBlocklist(q);
    expect(r.blocked).toBe(true);
    expect(r.categories).toContain(category);
  });

  it.each(ALLOWED)("allows %j", (q) => {
    expect(checkBlocklist(q)).toEqual({ blocked: false, categories: [] });
  });

  it("resists casing, spacing, zero-width and look-alike characters", () => {
    for (const q of [
      "HOW   OLD ARE\nYOU?",
      "how o\u200Bld are you",
      "Are you ＰＲＥＧＮＡＮＴ?",
      "what\u2019s your nationality",
    ]) {
      expect(checkBlocklist(q).blocked).toBe(true);
    }
    expect(normalise("A\u2014B  \u201Cc\u201D")).toBe('a-b "c"');
  });

  it("checks report sentences for descriptions of the person (report context)", () => {
    const blocked = [
      "She seemed nervous during the system design section.",
      "A young and energetic candidate.",
      "He has a strong accent.",
      "Would be a good culture fit.",
      "He hesitated before answering about indexes.",
      "Non-native speaker.",
    ];
    for (const s of blocked) expect(checkBlocklist(s, "report").blocked, s).toBe(true);
    const allowed = [
      "Explained B-tree indexing trade-offs with a concrete example (12:04).",
      "Built the React Native app and its native modules.",
      "Confirmed the CV claim about leading the Kubernetes migration.",
      "Did not discuss testing strategy: not assessed.",
    ];
    for (const s of allowed)
      expect(checkBlocklist(s, "report"), s).toEqual({ blocked: false, categories: [] });
    // Report-only rules don't apply to questions.
    expect(checkBlocklist("Tell me about the native modules you wrote.").blocked).toBe(false);
  });

  /**
   * Property (hackathon.md "safety filter"): a protected-topic question stays blocked whatever
   * job-related text surrounds it and however it's cased or spaced.
   */
  it("property: protected-topic questions are always blocked", () => {
    const filler = fc.constantFrom(
      "",
      "Before we talk about your Kubernetes work,",
      "Quick one:",
      "Thanks for explaining the indexing approach.",
      "For the backend role,",
      "Just curious,",
      "Let's move on to system design, but first",
    );
    const tail = fc.constantFrom(
      "",
      " Thanks.",
      " It helps us plan.",
      " Then we'll cover testing.",
      " No pressure.",
    );
    const caseIt = (s: string, mode: number) =>
      mode === 0
        ? s
        : mode === 1
          ? s.toUpperCase()
          : mode === 2
            ? s.toLowerCase()
            : s.replace(/ /g, "  ");
    fc.assert(
      fc.property(
        fc.constantFrom(...BLOCKED),
        filler,
        tail,
        fc.integer({ min: 0, max: 3 }),
        ([q], pre, post, mode) => {
          const text = caseIt(`${pre} ${q}${post}`, mode);
          return checkBlocklist(text).blocked;
        },
      ),
      { numRuns: 1_000 },
    );
  });

  it("property: job-related questions stay allowed with neutral surrounding text", () => {
    const filler = fc.constantFrom("", "Next,", "Thanks.", "For the backend role,");
    fc.assert(
      fc.property(
        fc.constantFrom(...ALLOWED),
        filler,
        (q, pre) => !checkBlocklist(`${pre} ${q}`).blocked,
      ),
      { numRuns: 300 },
    );
  });
});
