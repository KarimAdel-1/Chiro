import { INTERVIEW_STATUSES } from "@ii/validation";
import { describe, expect, it } from "vitest";
import { BOARD_TABS, toBoardInterviews, toBoardStatus, type InterviewView } from "./interviews";

/** Spec 05 task 9.1: the one status-to-board mapping (design table, Req 10.2). */

describe("toBoardStatus", () => {
  it("maps every interview status (exhaustive)", () => {
    const got = Object.fromEntries(
      INTERVIEW_STATUSES.map((s) => [s, toBoardStatus(s, { reportApproved: false })]),
    );
    expect(got).toEqual({
      scheduled: "scheduled",
      in_progress: "live",
      syncing: "live",
      completed: "awaiting_review",
      failed: "failed",
      cancelled: null,
    });
    expect(toBoardStatus("completed", { reportApproved: true })).toBe("completed");
  });

  it("puts each board status in exactly one tab, failed under Awaiting review", () => {
    const tabOf = (s: string) =>
      BOARD_TABS.filter((t) => (t.statuses as readonly string[]).includes(s));
    for (const s of ["scheduled", "live", "awaiting_review", "completed", "failed"]) {
      expect(tabOf(s)).toHaveLength(1);
    }
    expect(tabOf("failed")[0]!.id).toBe("review");
    expect(tabOf("live")[0]!.id).toBe("upcoming");
  });

  it("leaves cancelled interviews off the board and keeps no-interviewer rows", () => {
    const view = (id: string, status: InterviewView["status"]): InterviewView => ({
      id,
      applicationId: "a",
      candidateId: "c",
      candidateName: "Sam Synthetic",
      roleId: "r",
      roleTitle: "Backend Engineer",
      rubricVersionId: "v",
      roundType: "technical",
      roundLabel: "Technical",
      scheduledAt: "2026-11-20T09:00:00.000Z",
      plannedDurationMin: 60,
      status,
      note: null,
      interviewers: [],
      prepStatus: null,
      createdAt: "2026-11-15T09:00:00.000Z",
      updatedAt: "2026-11-15T09:00:00.000Z",
    });
    const rows = toBoardInterviews([view("1", "scheduled"), view("2", "cancelled")]);
    expect(rows).toEqual([
      expect.objectContaining({
        id: "1",
        kind: "Technical",
        status: "scheduled",
        interviewers: [],
        durationMin: 60,
      }),
    ]);
    expect(rows[0]!.mode).toBeUndefined();
  });
});
