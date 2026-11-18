import { describe, expect, it } from "vitest";
import { toRecordingTime } from "@/components/app/session-player";
import { pausesFrom } from "@/server/services/playback";
import { failureMessage, withSessionState, type Interview } from "./interviews";

/** Spec 06 task 27.5: the board follows session state; playback times and pauses. */

const row: Interview = {
  id: "i1",
  candidateId: "c1",
  candidateName: "Maya Okafor",
  roleId: "r1",
  roleTitle: "Backend Engineer",
  kind: "Technical",
  interviewers: ["Ada"],
  scheduledAt: "2026-11-18T10:00:00.000Z",
  durationMin: 60,
  status: "scheduled",
  prepStatus: null,
};

describe("withSessionState (Req 26.1)", () => {
  it("labels live sessions and explains failures, through toBoardStatus", () => {
    expect(withSessionState(row, { status: "in_progress" })).toMatchObject({
      status: "live",
      liveLabel: "In progress",
    });
    expect(withSessionState(row, { status: "syncing" })).toMatchObject({
      status: "live",
      liveLabel: "Syncing",
    });
    expect(withSessionState(row, { status: "completed" })).toMatchObject({
      status: "awaiting_review",
      liveLabel: undefined,
    });
    expect(
      withSessionState(row, { status: "failed", failureCode: "UPLOAD_ABANDONED" }),
    ).toMatchObject({
      status: "failed",
      failedReason: failureMessage("UPLOAD_ABANDONED"),
    });
    expect(withSessionState(row, { status: "cancelled" })).toBeNull();
    // Spec 03: an approved report moves a finished interview to Completed.
    expect(withSessionState(row, { status: "completed", reportApproved: true })).toMatchObject({
      status: "completed",
    });
    expect(failureMessage(null)).toBe("The session didn't finish.");
  });
});

describe("playback clocks (Req 27.4)", () => {
  it("pairs pauses and resumes, and closes an open pause at the end", () => {
    expect(
      pausesFrom(
        [
          { type: "started", atMs: 0 },
          { type: "paused", atMs: 5_000 },
          { type: "resumed", atMs: 12_000 },
          { type: "paused", atMs: 20_000 },
        ],
        25_000,
      ),
    ).toEqual([
      { fromMs: 5_000, toMs: 12_000 },
      { fromMs: 20_000, toMs: 25_000 },
    ]);
  });

  it("moves session-clock times onto the recording, which skips paused time", () => {
    const pauses = [{ fromMs: 5_000, toMs: 12_000 }];
    expect(toRecordingTime(3_000, pauses)).toBe(3_000);
    expect(toRecordingTime(8_000, pauses)).toBe(5_000);
    expect(toRecordingTime(15_000, pauses)).toBe(8_000);
  });
});
