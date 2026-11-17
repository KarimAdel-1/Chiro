// Fake AI for this file (spec 06 D25).
process.env.AI_FAKE = "1";

import { createDatabase, withWorkspace, schema } from "@ii/database";
import type * as Database from "@ii/database";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as captureSettings from "@/app/api/v1/workspaces/[workspaceId]/capture-settings/route";
import * as consentsRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/consents/route";
import { call, makeWorkspace, type WorkspaceFixture } from "./helpers";
import { makeCandidate, makeRole, scheduleAs } from "./interview-fixtures";

/**
 * Spec 06 task 29.1 (Req 29.4): when the audit write of a sensitive action fails, the action
 * fails with it. The consent's audit row is written in the same transaction, so a failing write
 * leaves no consent behind.
 */

const FAILING = new Set(["interview.consent_confirmed", "notice.version_created"]);

vi.mock("@ii/database", async (importOriginal) => {
  const real = await importOriginal<typeof Database>();
  return {
    ...real,
    recordAudit: async (...args: Parameters<typeof real.recordAudit>) => {
      if (FAILING.has(args[1].action)) throw new Error("audit store unavailable");
      return real.recordAudit(...args);
    },
  };
});

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 3 });
let W: WorkspaceFixture;
let interviewId: string;

beforeAll(async () => {
  W = await makeWorkspace(app.db, "auditfail");
  const role = await makeRole(W, { title: "Audit role" });
  const { applicationId } = await makeCandidate(app.db, W, role.roleId, { name: "Audit Cand" });
  interviewId = (
    await scheduleAs(W.members.owner, W, applicationId, [W.members.interviewer.userId])
  ).body.interview.id;
});
afterAll(async () => {
  await app.close();
});

describe("a failed audit write fails the action (Req 29.4)", () => {
  it("records no consent when its audit row can't be written", async () => {
    const notice = (
      await call(captureSettings.GET, { as: W.members.interviewer, params: { workspaceId: W.id } })
    ).body.notice;
    const r = await call(consentsRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { workspaceId: W.id, interviewId },
      body: {
        noticeVersionId: notice.versionId,
        outcome: "confirmed",
        candidateAgreement: "agreed",
      },
    });
    expect(r.status).toBe(500);
    const rows = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (s) =>
      s.tx
        .select()
        .from(schema.interviewConsents)
        .where(eq(schema.interviewConsents.interviewId, interviewId)),
    );
    expect(rows).toEqual([]);
  });

  it("keeps the old notice when the new version's audit row can't be written", async () => {
    const before = (
      await call(captureSettings.GET, { as: W.members.owner, params: { workspaceId: W.id } })
    ).body;
    const r = await call(captureSettings.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: { workspaceId: W.id },
      body: {
        ...before.settings,
        noticeText: "A changed notice.",
        readAloudScript: before.notice.readAloudScript,
        invitationLine: before.notice.invitationLine,
        consentMode: before.notice.consentMode,
        recordingEnabled: before.notice.recordingEnabled,
      },
    });
    expect(r.status).toBe(500);
    const after = (
      await call(captureSettings.GET, { as: W.members.owner, params: { workspaceId: W.id } })
    ).body;
    expect(after.notice).toMatchObject({
      version: before.notice.version,
      noticeText: before.notice.noticeText,
    });
  });
});
