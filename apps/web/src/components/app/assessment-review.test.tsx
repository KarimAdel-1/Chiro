// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssessmentPayload,
  AssessmentView,
  RatingView,
  ScoreView,
} from "@/lib/views/assessments";
import { AssessmentReview, type ReviewHeader } from "./assessment-review";

/**
 * Spec 03 task 6.6: component tests for the review screen. The states before a review exists,
 * the reviewer's gates (open every rating, a reason for a change, approve when all confirmed),
 * the score breakdown, and the hiring manager's read-only view without the draft score (D7).
 */

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ api }));
// The logo mark's static import has no size outside Next's bundler.
vi.mock("next/image", () => ({
  default: ({ alt }: { alt: string }) => <img alt={alt} />,
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: { href: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const WS = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const header: ReviewHeader = {
  candidateName: "Maya Okafor",
  roleTitle: "Backend Engineer",
  roundLabel: "Screening",
  backHref: "/app/northwind/interviews",
  backLabel: "Interviews",
  transcriptHref: "/app/northwind/interviews/x",
};

function rating(id: string, label: string, over: Partial<RatingView> = {}): RatingView {
  return {
    id,
    label,
    target: "competency",
    weight: 2,
    proposed: "meets",
    anchorLevel: "meets",
    anchorText: "Explains trade-offs with an example.",
    rationale: "Described sizing a connection pool under load.",
    evidence: [
      {
        supports: true,
        evidence: {
          kind: "transcript",
          quote: "We capped the pool at forty",
          atMs: 61_000,
          segmentIds: [],
        },
      },
    ] as RatingView["evidence"],
    limitations: [],
    failed: false,
    confirmed: null,
    changeReason: null,
    confirmedBy: null,
    opened: false,
    ...over,
  };
}

function score(over: Partial<ScoreView> = {}): ScoreView {
  return {
    score: 75,
    coverage: 1,
    coverageThreshold: 0.6,
    breakdown: [],
    knockOutFlags: [],
    formulaVersion: "1",
    policyVersion: "1.0",
    computedAt: "2026-11-18T10:00:00.000Z",
    ...over,
  };
}

function view(over: Partial<AssessmentView> = {}): AssessmentView {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    sessionId: SESSION,
    interviewId: "44444444-4444-4444-8444-444444444444",
    applicationId: null,
    practice: false,
    status: "needs_review",
    mode: "review",
    createdAt: "2026-11-18T10:00:00.000Z",
    policyVersion: "1.0",
    limitations: [],
    counts: {},
    answers: [],
    cvChecks: [],
    ratings: [rating("r1", "System design"), rating("r2", "Communication")],
    policyChecks: [],
    clarify: [],
    scores: { draft: score({ score: 75 }), confirmed: score({ score: null, coverage: 0 }) },
    report: {
      id: "55555555-5555-4555-8555-555555555555",
      version: 1,
      status: "needs_review",
      revision: 1,
      sections: {
        summary: "Solid on design; communication was clear.",
        strengths: [],
        concerns: [],
        jobFit: [],
        openQuestions: [],
      },
      aiSections: null,
      critic: { pass: true, issues: [] },
      blocked: 0,
      editedBy: null,
      approvedBy: null,
      approvedAt: null,
    },
    reportVersions: [],
    consent: null,
    ...over,
  };
}

const payload = (over: Partial<AssessmentPayload> = {}): AssessmentPayload => ({
  state: "needs_review",
  errorCode: null,
  canStart: false,
  assessment: view(),
  ...over,
});

const renderReview = (p: AssessmentPayload) =>
  render(<AssessmentReview workspaceId={WS} sessionId={SESSION} header={header} initial={p} />);

/** The Score panel (by its heading), so its numbers aren't confused with the mobile bar. */
const scorePanel = () =>
  screen.getByRole("heading", { name: "Confirmed score" }).closest("section") as HTMLElement;

beforeEach(() => api.mockReset());

describe("review states before a review exists", () => {
  it("queued: says the analysis is running and checks again", async () => {
    vi.useFakeTimers();
    api.mockResolvedValue({ ok: true, data: payload({ state: "running", assessment: null }) });
    renderReview(payload({ state: "queued", assessment: null }));
    expect(screen.getByText(/Listening back through the interview/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    expect(api).toHaveBeenCalledWith(`/workspaces/${WS}/sessions/${SESSION}/assessment`);
    vi.useRealTimers();
  });

  it("failed: explains the failure in plain words and offers Try again", async () => {
    api.mockResolvedValue({ ok: true, data: payload({ state: "queued", assessment: null }) });
    renderReview(
      payload({
        state: "failed",
        errorCode: "ASSESSMENT_NO_SPEAKERS",
        canStart: true,
        assessment: null,
      }),
    );
    expect(screen.getByText(/The transcript has no speaker labels/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(api).toHaveBeenCalledWith(`/workspaces/${WS}/sessions/${SESSION}/assessment`, {
      method: "POST",
      body: {},
    });
    expect(screen.getByText(/Listening back through the interview/)).toBeTruthy();
  });

  it("none: runs on demand only when allowed, otherwise says it starts on its own", () => {
    const { unmount } = renderReview(payload({ state: "none", canStart: true, assessment: null }));
    expect(screen.getByRole("button", { name: "Run analysis" })).toBeTruthy();
    unmount();
    renderReview(payload({ state: "none", canStart: false, assessment: null }));
    expect(screen.queryByRole("button", { name: "Run analysis" })).toBeNull();
    expect(screen.getByText(/starts on its own/)).toBeTruthy();
  });

  it("a re-run over a reviewed assessment asks before discarding the review", async () => {
    api.mockResolvedValueOnce({
      ok: false,
      error: { code: "ASSESSMENT_REVIEWED", message: "Reviewed" },
    });
    renderReview(payload({ canStart: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Re-run analysis" }));
    });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("replaces this review");
    api.mockResolvedValueOnce({ ok: true, data: payload({ state: "queued" }) });
    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Discard my review and re-run" }));
    });
    expect(api).toHaveBeenLastCalledWith(`/workspaces/${WS}/sessions/${SESSION}/assessment`, {
      method: "POST",
      body: { discardReview: true },
    });
  });
});

describe("the reviewer's gates", () => {
  it("drafts are marked; accept-all waits until every rating was opened; approve waits for all", () => {
    renderReview(payload());
    // ADR-030: the AI's scores count straight away; the review says so.
    expect(screen.getByText(/Scored by AI. If you disagree/)).toBeTruthy();
    const acceptAll = screen.getByRole("button", { name: "Open each rating first (2 left)" });
    expect((acceptAll as HTMLButtonElement).disabled).toBe(true);
    const approve = screen.getByRole("button", { name: /Approve report/ });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect(approve.getAttribute("title")).toBe("Confirm every rating first");
  });

  it("opening a rating records it and shows the rationale, anchor and quotes", async () => {
    api.mockResolvedValue({ ok: true, data: {} });
    renderReview(payload());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /System design/ }));
    });
    expect(api).toHaveBeenCalledWith(`/workspaces/${WS}/assessments/${view().id}/ratings/r1/open`, {
      method: "POST",
    });
    const card = screen.getByRole("radiogroup", { name: "System design" }).closest("li")!;
    expect(within(card).getByText(/Described sizing a connection pool/)).toBeTruthy();
    expect(screen.getByText(/Rubric anchor \(Meets\)/)).toBeTruthy();
    expect(screen.getByText(/We capped the pool at forty/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open each rating first (1 left)" })).toBeTruthy();
  });

  it("accepting the proposal confirms it without a reason", async () => {
    api.mockResolvedValue({ ok: true, data: payload() });
    renderReview(payload());
    const group = screen.getByRole("radiogroup", { name: "System design" });
    await act(async () => {
      fireEvent.click(within(group).getByRole("radio", { name: "Meets" }));
    });
    expect(api).toHaveBeenCalledWith(`/workspaces/${WS}/assessments/${view().id}/ratings/r1`, {
      method: "PATCH",
      body: { level: "meets" },
    });
  });

  it("choosing a different level asks why, and sends the reason with it", async () => {
    api.mockResolvedValue({ ok: true, data: payload() });
    renderReview(payload());
    const group = screen.getByRole("radiogroup", { name: "System design" });
    await act(async () => {
      fireEvent.click(within(group).getByRole("radio", { name: "Exceeds" }));
    });
    expect(api).not.toHaveBeenCalledWith(
      expect.stringContaining("/ratings/r1"),
      expect.objectContaining({ method: "PATCH" }),
    );
    const reason = screen.getByLabelText("Why Exceeds instead of Meets?");
    const confirm = screen.getByRole("button", { name: "Confirm Exceeds" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(reason, { target: { value: "Also led the rollout" } });
    expect(confirm.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(api).toHaveBeenCalledWith(`/workspaces/${WS}/assessments/${view().id}/ratings/r1`, {
      method: "PATCH",
      body: { level: "exceeds", reason: "Also led the rollout" },
    });
  });

  it("with every rating confirmed, Approve sends the report revision", async () => {
    const confirmed = view({
      ratings: [
        rating("r1", "System design", { opened: true, confirmed: "meets" }),
        rating("r2", "Communication", { opened: true, confirmed: "exceeds" }),
      ],
    });
    api.mockResolvedValue({
      ok: true,
      data: payload({ assessment: confirmed, state: "approved" }),
    });
    renderReview(payload({ assessment: confirmed }));
    expect(screen.queryByRole("button", { name: /Accept all proposals|Open each/ })).toBeNull();
    const approve = screen.getByRole("button", { name: /Approve report/ }) as HTMLButtonElement;
    expect(approve.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(approve);
    });
    expect(api).toHaveBeenCalledWith(
      `/workspaces/${WS}/assessments/${confirmed.id}/report/approve`,
      { method: "POST", body: { revision: 1 } },
    );
  });

  it("a stale report reloads the review and shows the message", async () => {
    const confirmed = view({
      ratings: [rating("r1", "System design", { opened: true, confirmed: "meets" })],
    });
    api
      .mockResolvedValueOnce({
        ok: false,
        error: { code: "REPORT_STALE", message: "The report changed. Check it again." },
      })
      .mockResolvedValueOnce({ ok: true, data: payload({ assessment: confirmed }) });
    renderReview(payload({ assessment: confirmed }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Approve report/ }));
    });
    expect(screen.getByRole("alert").textContent).toBe("The report changed. Check it again.");
    expect(api).toHaveBeenLastCalledWith(`/workspaces/${WS}/sessions/${SESSION}/assessment`);
  });
});

describe("score breakdown", () => {
  it("shows confirmed points per competency and coverage against the threshold", () => {
    renderReview(
      payload({
        assessment: view({
          ratings: [
            rating("r1", "System design", { opened: true, confirmed: "exceeds", weight: 3 }),
            rating("r2", "Communication", { opened: true, confirmed: null, weight: 1 }),
          ],
          scores: {
            draft: score({ score: 81 }),
            confirmed: score({ score: 100, coverage: 0.75, coverageThreshold: 0.6 }),
          },
        }),
      }),
    );
    const panel = scorePanel();
    expect(within(panel).getByText("1 of 2 ratings confirmed")).toBeTruthy();
    expect(within(panel).getByText("75%")).toBeTruthy();
    expect(within(panel).getByText("Needed 60%")).toBeTruthy();
    const design = within(panel).getByText("System design").closest("li")!;
    expect(design.textContent).toContain("· 3");
    expect(design.textContent).toContain("100");
    const comms = within(panel).getByText("Communication").closest("li")!;
    expect(comms.textContent).toContain("—");
    // ADR-030: with a confirmed score, the separate draft box is no longer shown.
    expect(within(panel).queryByText("Draft score from proposals")).toBeNull();
  });

  it("below the coverage threshold says Insufficient evidence; knock-outs are flagged, not decided", () => {
    renderReview(
      payload({
        assessment: view({
          scores: {
            draft: score({ score: null }),
            confirmed: score({
              score: null,
              coverage: 0.3,
              knockOutFlags: [{ id: "k1", label: "Right to work in the EU" }],
            }),
          },
        }),
      }),
    );
    const panel = scorePanel();
    expect(within(panel).getAllByText("Insufficient evidence").length).toBeGreaterThan(0);
    expect(within(panel).getByText(/Knock-out not met: Right to work in the EU/)).toBeTruthy();
  });

  it("not assessed counts as no points", () => {
    renderReview(
      payload({
        assessment: view({
          ratings: [
            rating("r1", "System design", { opened: true, confirmed: "not_assessed" }),
            rating("r2", "Communication", { opened: true, confirmed: "below" }),
          ],
        }),
      }),
    );
    const panel = scorePanel();
    expect(within(panel).getByText("System design").closest("li")!.textContent).toContain("—");
    expect(within(panel).getByText("Communication").closest("li")!.textContent).toContain("25");
  });
});

describe("read-only view (hiring manager, D7)", () => {
  it("shows the approved report and confirmed score, never the draft or any control", () => {
    renderReview(
      payload({
        state: "approved",
        assessment: view({
          mode: "read",
          status: "approved",
          ratings: [rating("r1", "System design", { opened: true, confirmed: "meets" })],
          scores: { draft: null, confirmed: score({ score: 75 }) },
          report: { ...view().report!, status: "approved", approvedBy: "Nina Patel" },
        }),
      }),
    );
    expect(screen.queryByText(/Draft score/)).toBeNull();
    expect(screen.queryByText(/Scored by AI. If you disagree/)).toBeNull();
    expect(screen.queryByText(/Only reviewers see the draft/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve|Re-run|Accept all|Edit/ })).toBeNull();
    for (const radio of screen.getAllByRole("radio")) {
      expect((radio as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByText(/Approved by Nina Patel/)).toBeTruthy();
  });
});

describe("the report document (D16, D17)", () => {
  const withReport = (status: "needs_review" | "approved") =>
    view({
      status: status === "approved" ? "approved" : "needs_review",
      ratings: [
        rating("r1", "System design", {
          opened: true,
          confirmed: status === "approved" ? "meets" : null,
        }),
      ],
      report: {
        ...view().report!,
        status,
        approvedBy: status === "approved" ? "Nina Patel" : null,
        sections: {
          ...view().report!.sections,
          overview:
            "The candidate was evaluated through a technical discussion covering PostgreSQL.",
          strengths: [{ text: "Explained the pool sizing with numbers.", evidence: [] }],
          concerns: [{ text: "Failover stayed general.", evidence: [] }],
          verdict: "Suitable for a mid-level backend role on this evidence.",
        },
      },
    });

  it("shows the template's six sections and the AI's verdict, with no editing", () => {
    renderReview(payload({ assessment: withReport("needs_review") }));
    const doc = screen.getByRole("article");
    for (const h of [
      "Overview",
      "Assessment Summary",
      "Strengths",
      "Areas of Improvement",
      "Scoring Criteria",
      "Final Verdict",
    ])
      expect(within(doc).getByRole("heading", { name: new RegExp(h) })).toBeTruthy();
    expect(within(doc).getByText(/technical discussion covering PostgreSQL/)).toBeTruthy();
    expect(
      within(doc).getByText("Suitable for a mid-level backend role on this evidence."),
    ).toBeTruthy();
    // A draft: the proposed level stands in (7.5 for Meets), marked as a proposal; no PDF yet.
    expect(within(doc).getByTitle("Proposed, not confirmed yet").textContent).toBe("7.5");
    // D39: a report not yet approved can be downloaded too; the document says it isn't reviewed.
    expect(within(doc).queryByRole("link", { name: /Download PDF/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("an approved report offers the PDF", () => {
    renderReview(payload({ state: "approved", assessment: withReport("approved") }));
    const link = within(screen.getByRole("article")).getByRole("link", { name: /Download PDF/ });
    expect(link.getAttribute("href")).toBe(
      `/api/v1/workspaces/${WS}/interviews/${view().interviewId}/report-pdf`,
    );
  });
});

describe("accessibility", () => {
  it("the review has no axe violations", async () => {
    const { container } = renderReview(payload());
    const result = await axe.run(container, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
