import { LEVEL_POINTS, RATING_LABELS, type RatingLevel } from "@ii/shared";
import type { AssessmentView } from "./views/assessments";

/**
 * What the report PDF shows (spec 03 D16), in the order of the hiring team's own report
 * template: overview, assessment summary, strengths, areas of improvement, scoring criteria
 * (score out of 10 with a comment per area), final verdict (overall score and the
 * interviewer's recommendation). Built only from the approved report and confirmed ratings.
 */
export type ReportPdfModel = {
  title: string;
  candidateName: string;
  roleTitle: string;
  date: string;
  overview: string;
  summary: string;
  strengths: string[];
  improvements: string[];
  scores: { area: string; score: string; comment: string }[];
  overall: string;
  verdict: string | null;
  flags: string[];
  approvedBy: string | null;
  version: number;
  policyVersion: string;
};

const POINTS_OUT_OF_10 = (level: RatingLevel | null): string =>
  level && level !== "not_assessed" ? String(LEVEL_POINTS[level] / 10) : "–";

/** "a, b and c" */
const listOf = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/** The first sentence, cut to fit a table cell. */
function short(text: string, max = 90): string {
  const first = text.split(/(?<=[.!?])\s/)[0]!.trim();
  return first.length <= max ? first : `${first.slice(0, max - 1).trimEnd()}…`;
}

/** dd/mm/yyyy, as in the template. */
const ddmmyyyy = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
};

export function reportPdfModel(
  a: AssessmentView,
  ctx: { candidateName: string; roleTitle: string; roundLabel: string | null; date: string },
): ReportPdfModel {
  const report = a.report!;
  const s = report.sections;
  // "Technical", "Screening"…: the round's name without a trailing "interview".
  const kind = (ctx.roundLabel ?? "").replace(/\s*interview$/i, "").trim();
  const areas = a.ratings.map((r) => r.label);
  const questions = a.answers.length;
  const confirmed = a.scores.confirmed;
  return {
    title: `${kind} Interview Evaluation Report`.trim(),
    candidateName: ctx.candidateName,
    roleTitle: ctx.roleTitle,
    date: ddmmyyyy(ctx.date),
    overview:
      `The candidate was evaluated through ${kind ? `a ${kind.toLowerCase()} interview` : "an interview"}` +
      (questions ? ` of ${questions} question${questions === 1 ? "" : "s"}` : "") +
      (areas.length ? ` covering ${listOf(areas)}.` : "."),
    summary: s.summary,
    strengths: s.strengths.map((x) => x.text),
    improvements: s.concerns.map((x) => x.text),
    scores: a.ratings.map((r) => ({
      area: r.label,
      score: POINTS_OUT_OF_10(r.confirmed),
      comment:
        r.confirmed === "not_assessed"
          ? RATING_LABELS.not_assessed
          : r.changeReason
            ? short(r.changeReason)
            : r.rationale
              ? short(r.rationale)
              : RATING_LABELS[r.confirmed ?? "not_assessed"],
    })),
    overall:
      confirmed?.score === null || confirmed === null
        ? "Insufficient evidence"
        : `${(confirmed.score / 10).toFixed(1)} / 10`,
    verdict: s.verdict?.trim() || null,
    flags: confirmed?.knockOutFlags.map((f) => f.label) ?? [],
    approvedBy: report.approvedBy,
    version: report.version,
    policyVersion: a.policyVersion,
  };
}
