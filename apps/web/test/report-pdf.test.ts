import { describe, expect, it } from "vitest";
import { reportPdfModel } from "@/lib/report-pdf-model";
import type { AssessmentView, RatingView } from "@/lib/views/assessments";
import { renderInterviewReportPdf } from "@/server/pdf/interview-report";

/** Spec 03 D16: the report PDF's content (the team's template) and that it renders. */

const rating = (label: string, over: Partial<RatingView> = {}): RatingView => ({
  id: label,
  label,
  target: "competency",
  weight: 1,
  proposed: "meets",
  anchorLevel: null,
  anchorText: null,
  rationale: "Strong practical workflow. Explained the retry design in detail.",
  evidence: [],
  limitations: [],
  failed: false,
  confirmed: "meets",
  changeReason: null,
  confirmedBy: "Nina Patel",
  opened: true,
  ...over,
});

const item = (text: string) => ({ text, evidence: [] });

const view = (over: Partial<AssessmentView> = {}): AssessmentView => ({
  id: "a",
  sessionId: "s",
  interviewId: "i",
  applicationId: "app",
  practice: false,
  status: "approved",
  mode: "review",
  createdAt: "2026-07-05T10:00:00.000Z",
  policyVersion: "1.0",
  limitations: [],
  counts: {},
  answers: [{} as never, {} as never, {} as never],
  cvChecks: [],
  ratings: [
    rating("Automation Fundamentals", { confirmed: "exceeds" }),
    rating("CI/CD Integration", {
      confirmed: "partially_meets",
      changeReason: "Limited hands-on exposure.",
    }),
    rating("Parallel Execution", { confirmed: "not_assessed" }),
  ],
  policyChecks: [],
  clarify: [],
  scores: {
    draft: null,
    confirmed: {
      score: 78,
      coverage: 0.8,
      coverageThreshold: 0.6,
      breakdown: [],
      knockOutFlags: [],
      formulaVersion: "1",
      policyVersion: "1.0",
      computedAt: "2026-07-05T10:00:00.000Z",
    },
  },
  report: {
    id: "r",
    version: 2,
    status: "approved",
    revision: 3,
    sections: {
      summary: "Solid practical experience with Playwright-based automation.",
      strengths: [
        item("Strong Playwright practical experience"),
        item("Good Page Object Model knowledge"),
      ],
      concerns: [item("BDD concepts and Gherkin syntax")],
      jobFit: [],
      openQuestions: [],
      verdict: "Suitable for a mid-level automation QA role.",
    },
    aiSections: null,
    critic: null,
    blocked: 0,
    editedBy: null,
    approvedBy: "Nina Patel",
    approvedAt: "2026-07-05T12:00:00.000Z",
  },
  reportVersions: [],
  consent: null,
  ...over,
});

const ctx = {
  candidateName: "Mohamed AlHamalawy",
  roleTitle: "Senior Quality Assurance (Automation)",
  roundLabel: "Technical",
  date: "2026-07-05T12:00:00.000Z",
};

describe("report PDF content", () => {
  it("follows the template: header, overview, summary, strengths, improvements, scores, verdict", () => {
    const m = reportPdfModel(view(), ctx);
    expect(m.title).toBe("Technical Interview Evaluation Report");
    expect(m.date).toBe("05/07/2026");
    expect(m.overview).toBe(
      "The candidate was evaluated through a technical interview of 3 questions covering Automation Fundamentals, CI/CD Integration and Parallel Execution.",
    );
    expect(m.summary).toMatch(/Playwright/);
    expect(m.strengths).toEqual([
      "Strong Playwright practical experience",
      "Good Page Object Model knowledge",
    ]);
    expect(m.improvements).toEqual(["BDD concepts and Gherkin syntax"]);
    expect(m.scores).toEqual([
      {
        area: "Automation Fundamentals",
        score: "10",
        comment: "Strong practical workflow.",
        proposed: false,
      },
      {
        area: "CI/CD Integration",
        score: "5",
        comment: "Limited hands-on exposure.",
        proposed: false,
      },
      { area: "Parallel Execution", score: "–", comment: "Not assessed", proposed: false },
    ]);
    expect(m.overall).toBe("7.8 / 10");
    expect(m.verdict).toBe("Suitable for a mid-level automation QA role.");
  });

  it("without a confirmed score or a written recommendation it says so, and flags knock-outs", () => {
    const v = view();
    v.scores.confirmed = {
      ...v.scores.confirmed!,
      score: null,
      knockOutFlags: [{ id: "k", label: "Right to work in the EU" }],
    };
    v.report!.sections.verdict = "  ";
    const m = reportPdfModel(v, { ...ctx, roundLabel: null });
    expect(m.overall).toBe("Insufficient evidence");
    expect(m.verdict).toBeNull();
    expect(m.flags).toEqual(["Right to work in the EU"]);
    expect(m.title).toBe("Interview Evaluation Report");
    expect(m.overview).toMatch(/^The candidate was evaluated through an interview of 3 questions/);
  });

  it("uses the AI's overview (D17); a draft shows proposals and the draft score, marked", () => {
    const v = view();
    v.report!.sections.overview = "The candidate was evaluated through a technical discussion.";
    v.report!.status = "needs_review";
    v.ratings[0] = { ...v.ratings[0]!, confirmed: null, proposed: "meets" };
    v.scores.confirmed = { ...v.scores.confirmed!, score: null };
    v.scores.draft = { ...v.scores.confirmed, score: 64 };
    const m = reportPdfModel(v, ctx);
    expect(m.overview).toBe("The candidate was evaluated through a technical discussion.");
    expect(m.approved).toBe(false);
    expect(m.scores[0]).toMatchObject({ score: "7.5", proposed: true });
    expect(m.overall).toBe("6.4 / 10");
  });

  it("renders an Arabic report with the Arabic fallback font (ADR-029)", async () => {
    const v = view();
    const report = v.report!;
    report.sections = {
      ...report.sections,
      summary: "خبرة عملية جيدة في أتمتة الاختبارات باستخدام Playwright.",
      verdict: "مناسب لدور اختبار آلي على المستوى المتوسط.",
    };
    const pdf = await renderInterviewReportPdf(reportPdfModel(v, ctx));
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    // The Arabic text is set in the embedded IBM Plex Sans Arabic subset, not left as blanks.
    expect(pdf.toString("latin1")).toMatch(/IBMPlexSansArabic/);
    if (process.env.PDF_OUT)
      await import("node:fs").then((fs) => fs.writeFileSync(process.env.PDF_OUT!, pdf));
  }, 30_000);

  it("renders a PDF", async () => {
    const pdf = await renderInterviewReportPdf(reportPdfModel(view(), ctx));
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(10_000);
  }, 30_000);
});
