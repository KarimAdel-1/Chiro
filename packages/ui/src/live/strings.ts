import { createContext, createElement, useContext, type ReactNode } from "react";

/**
 * The live panels' words. English by default (the desktop app); the web app passes its UI
 * language's version through `LiveStringsProvider`. `{name}` placeholders are filled by `fill`.
 */
export const LIVE_STRINGS_EN = {
  save: "Save",
  cancel: "Cancel",
  edit: "Edit",
  editLine: "Edit this line",
  transcript: "Transcript",
  transcriptSubtitle: "Live · what you see is what the copilot reads",
  live: "Live",
  nothingSaid: "Nothing said yet.",
  speakerUnknown: "Speaker?",
  candidate: "Candidate",
  interviewer: "Interviewer",
  other: "Other",
  you: "You",
  whoSaid: "Who said this",
  switchSpeaker: "{who} said this. Click if the other person did.",
  kindFollowUp: "Follow-up",
  kindVerifyClaim: "Check a claim",
  kindCoverGap: "Requirement gap",
  kindConsistency: "To clarify",
  kindPlanned: "From your plan",
  srcRequirement: "Requirement: {label}",
  srcRequirementDefault: "role requirement",
  srcCompetency: "Competency: {label}",
  srcCompetencyDefault: "rubric",
  srcPlan: "Plan: {label}",
  srcPlanDefault: "planned question",
  srcCv: "CV: {quote}",
  srcTranscript: "Said at {at}: “{quote}”",
  srcBank: "Question bank: {quote}",
  srcPrevious: "Earlier round",
  pinned: "Pinned",
  asked: "Asked",
  markAsked: "Mark asked",
  dismissed: "Dismissed",
  fromPlan: "From plan",
  sources: "Sources",
  goodAnswer: "What a good answer includes",
  limitedGuidance: "Limited guidance",
  pin: "Pin",
  dismiss: "Dismiss",
  suggestionsTitle: "Suggested next questions",
  suggestionsSubtitle: "After the candidate's last answer · checked before you see them",
  suggestionsEmpty: "Suggestions appear after the candidate answers.",
  keysLabel: "Keys:",
  keyAsked: "asked",
  keyPin: "pin",
  keyDismiss: "dismiss, on the open or focused question",
  coverage: "Coverage",
  coveredOf: "{covered} of {total} covered",
  noRequirements: "No requirements on this role yet",
  must: "Must",
  setByYou: "Set by you · click to go back to automatic",
  setYourself: "Click to set it yourself",
  covered: "Covered",
  touched: "Touched",
  notYet: "Not yet",
  byYou: " · you",
  persona: "Simulated candidate",
  weakSpots: "Weak spots in this practice",
  noExplanation: "No explanation available",
  explanationOf: "Explanation of {term}",
  closeExplanation: "Close the explanation",
  explainTerm: "Explain a term",
  termToExplain: "Term to explain",
  termPlaceholder: "For example: idempotency",
  explain: "Explain",
  explainQuoted: "Explain “{term}”",
  explaining: "Explaining…",
  close: "Close",
};

export type LiveStrings = typeof LIVE_STRINGS_EN;

const Ctx = createContext<LiveStrings>(LIVE_STRINGS_EN);

export function LiveStringsProvider({
  value,
  children,
}: {
  value?: Partial<LiveStrings>;
  children: ReactNode;
}) {
  return createElement(Ctx.Provider, { value: { ...LIVE_STRINGS_EN, ...value } }, children);
}

export const useLiveStrings = () => useContext(Ctx);

/** Fills `{key}` placeholders. */
export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
