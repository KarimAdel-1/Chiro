import type { WorkflowRun } from "@ii/database";
import { describe, expect, it } from "vitest";
import { toPrepView } from "./prep-status";

/** Spec 05 design "Status: PrepStatus derived from the run": every row of the table. */

const t = (min: number) => new Date(Date.UTC(2026, 10, 15, 10, min));
const plan = (over: Partial<Parameters<typeof toPrepView>[0] & object> = {}) => ({
  generatedAt: null,
  startErrorCode: null,
  startErrorAt: null,
  updatedAt: t(0),
  ...over,
});
const run = (status: WorkflowRun["status"], createdAt = t(5), errorCode: string | null = null) =>
  ({ status, createdAt, updatedAt: t(6), errorCode }) as WorkflowRun;

describe("toPrepView", () => {
  it("queued and running come from the run", () => {
    expect(toPrepView(plan(), 0, run("queued")).status).toBe("queued");
    expect(toPrepView(plan(), 3, run("running")).status).toBe("running");
    expect(toPrepView(plan(), 3, run("awaiting_human")).status).toBe("running");
  });

  it("a failed or cancelled run after the last persist shows failed with its code", () => {
    expect(toPrepView(plan(), 0, run("failed", t(5), "PREP_NO_PROFILE"))).toMatchObject({
      status: "failed",
      errorCode: "PREP_NO_PROFILE",
    });
    expect(toPrepView(plan(), 0, run("cancelled", t(5), "RUN_CANCELLED")).errorCode).toBe(
      "RUN_CANCELLED",
    );
    // An unsafe or missing code is replaced by a generic one.
    expect(toPrepView(plan(), 0, run("failed", t(5), "bad code!")).errorCode).toBe(
      "WORKFLOW_FAILED",
    );
  });

  it("an older failure doesn't hide a newer plan", () => {
    const p = plan({ generatedAt: t(10) });
    expect(toPrepView(p, 4, run("failed", t(5), "X_FAILED")).status).toBe("ready");
  });

  it("a start error shows failed until a later persist; the newest failure wins", () => {
    expect(
      toPrepView(plan({ startErrorCode: "ai_busy", startErrorAt: t(3) }), 0, null),
    ).toMatchObject({ status: "failed", errorCode: "ai_busy" });
    expect(
      toPrepView(
        plan({ startErrorCode: "ai_busy", startErrorAt: t(9) }),
        0,
        run("failed", t(5), "WORKFLOW_TIMEOUT"),
      ).errorCode,
    ).toBe("ai_busy");
    expect(
      toPrepView(
        plan({ startErrorCode: "ai_busy", startErrorAt: t(3), generatedAt: t(4) }),
        2,
        null,
      ).status,
    ).toBe("ready");
  });

  it("ready with content, none without", () => {
    expect(toPrepView(plan(), 2, null).status).toBe("ready");
    expect(toPrepView(plan({ generatedAt: t(1) }), 0, run("succeeded")).status).toBe("ready");
    expect(toPrepView(plan(), 0, null).status).toBe("none");
    expect(toPrepView(null, 0, null).status).toBe("none");
  });
});
