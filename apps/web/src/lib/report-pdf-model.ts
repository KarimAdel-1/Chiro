import { LEVEL_POINTS, RATING_LABELS, type RatingLevel } from "@ii/shared";
import type { AssessmentView } from "./views/assessments";

/**
 * The interview report document (spec 03 D16, D17), shared by the PDF and the in-app report so
 * both show the same thing, in the order of the hiring team's own template: overview,
 * assessment summary, strengths, areas of improvement, scoring criteria (a score out of 10 with
 * a comment per area) and the final verdict (overall score and recommendation). The AI writes
 * the text (D17); the scores come from the ratings. An approved report uses confirmed levels
 * and the confirmed score; a reviewer's draft view shows proposals until they're confirmed.
 */
export type ReportPdfModel = {
  title: string;
  /** The round's name without "interview", for the title in the UI language. */
  kind: string;
  /** No overall score: the UI says "Insufficient evidence" in its language. */
  insufficient: boolean;
  candidateName: string;
  roleTitle: string;
  date: string;
  overview: string;
  summary: string;
  strengths: string[];
  improvements: string[];
  scores: { area: string; score: string; comment: string; proposed: boolean }[];
  overall: string;
  verdict: string | null;
  flags: string[];
  approved: boolean;
  approvedBy: string | null;
  version: number;
  policyVersion: string;
};

const outOf10 = (level: RatingLevel | null): string =>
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
  const approved = report.status === "approved";
  // "Technical", "Screening"…: the round's name without a trailing "interview".
  const kind = (ctx.roundLabel ?? "").replace(/\s*interview$/i, "").trim();
  const areas = a.ratings.map((r) => r.label);
  const questions = a.answers.length;
  // Approved: confirmed values only. Draft (reviewers): proposals stand in until confirmed.
  const score = approved ? a.scores.confirmed : (a.scores.confirmed ?? a.scores.draft);
  const shownScore =
    !approved && a.scores.confirmed?.score == null ? (a.scores.draft ?? score) : score;
  return {
    title: `${kind} Interview Evaluation Report`.trim(),
    kind,
    candidateName: ctx.candidateName,
    roleTitle: ctx.roleTitle,
    date: ddmmyyyy(ctx.date),
    overview:
      s.overview?.trim() ||
      `The candidate was evaluated through ${kind ? `a ${kind.toLowerCase()} interview` : "an interview"}` +
        (questions ? ` of ${questions} question${questions === 1 ? "" : "s"}` : "") +
        (areas.length ? ` covering ${listOf(areas)}.` : "."),
    summary: s.summary,
    strengths: s.strengths.map((x) => x.text),
    improvements: s.concerns.map((x) => x.text),
    scores: a.ratings.map((r) => {
      const level = r.confirmed ?? (approved ? null : r.proposed);
      return {
        area: r.label,
        score: outOf10(level),
        proposed: r.confirmed === null && level !== null,
        comment:
          level === "not_assessed"
            ? RATING_LABELS.not_assessed
            : r.changeReason
              ? short(r.changeReason)
              : r.rationale
                ? short(r.rationale)
                : RATING_LABELS[level ?? "not_assessed"],
      };
    }),
    insufficient: shownScore?.score == null,
    overall:
      shownScore?.score == null
        ? "Insufficient evidence"
        : `${(shownScore.score / 10).toFixed(1)} / 10`,
    verdict: s.verdict?.trim() || null,
    flags: a.scores.confirmed?.knockOutFlags.map((f) => f.label) ?? [],
    approved,
    approvedBy: report.approvedBy,
    version: report.version,
    policyVersion: a.policyVersion,
  };
}
