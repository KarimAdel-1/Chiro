// AI on for this file: the web app only starts runs (no model calls), so the key is never used.
process.env.OPENAI_API_KEY = "test-key-never-sent";

import { randomUUID } from "node:crypto";
import {
  createDatabase,
  getWorkflowRun,
  insertRubricVersion,
  listAuditEvents,
  setAiLimits,
  updateWorkflowRunStatus,
  finishWorkflowRun,
  withWorkspace,
} from "@ii/database";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as requirementsRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/requirements/route";
import * as draftRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/draft-with-ai/route";
import * as rubricRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/route";
import * as versionRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/route";
import * as rolesRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import { call, makeWorkspace, type Member, type WorkspaceFixture } from "./helpers";

/** Spec 04 task 11: "Draft with AI" through the API (start, status, refusals, sources on save). */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
let W: WorkspaceFixture;
const ws = () => ({ workspaceId: W.id });
const sys = () => ({ workspaceId: W.id, userId: null });

beforeAll(async () => {
  W = await makeWorkspace(app.db, "rubric-ai");
});
afterAll(async () => {
  await app.close();
});

async function newRole(
  body: Record<string, unknown> = { description: "Design PostgreSQL schemas and lead incidents." },
) {
  return (
    await call(rolesRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: ws(),
      body: { title: "Backend Engineer", status: "open", ...body },
    })
  ).body.role.id as string;
}
const draft = (as: Member, roleId: string, requestId = randomUUID()) =>
  call(draftRoute.POST, { as, method: "POST", params: { ...ws(), roleId }, body: { requestId } });
const rubric = (roleId: string) =>
  call(rubricRoute.GET, { as: W.members.recruiter, params: { ...ws(), roleId } });
const jobsFor = async (runId: string) =>
  (
    await app.db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'ai.workflow.run' AND data->>'runId' = ${runId}`,
    )
  ).rows[0]!.n;

describe("Draft with AI", () => {
  it("starts a rubric.draft run with its job, and the rubric shows it running (202)", async () => {
    const roleId = await newRole();
    const res = await draft(W.members.recruiter, roleId);
    expect(res.status).toBe(202);
    const { runId, status } = res.body.aiDraft;
    expect(status).toBe("queued");
    const run = await withWorkspace(app.db, sys(), (s) => getWorkflowRun(s, runId));
    expect(run).toMatchObject({
      type: "rubric.draft",
      inputRef: { roleId },
      createdBy: W.members.recruiter.userId,
      reservedCostUsd: 0.2,
    });
    expect(await jobsFor(runId)).toBe(1);
    expect((await rubric(roleId)).body.rubric.aiDraft).toMatchObject({ runId, status: "queued" });

    // A second click while it runs returns the same run (200), and starts nothing.
    const again = await draft(W.members.recruiter, roleId);
    expect(again.status).toBe(200);
    expect(again.body.aiDraft.runId).toBe(runId);
    const audit = await withWorkspace(app.db, sys(), async (s) =>
      (await listAuditEvents(s, { limit: 50 })).events.filter(
        (e) => e.action === "rubric.ai_draft_requested",
      ),
    );
    expect(audit.filter((e) => e.resourceId === roleId)).toHaveLength(1);

    // A failure stays visible (with its code) until a newer version exists.
    await withWorkspace(app.db, sys(), async (s) => {
      await updateWorkflowRunStatus(s, runId, "running");
      await finishWorkflowRun(s, runId, "failed", "RUBRIC_DRAFT_EMPTY");
    });
    expect((await rubric(roleId)).body.rubric.aiDraft).toMatchObject({
      status: "failed",
      errorCode: "RUBRIC_DRAFT_EMPTY",
    });
  });

  it("refuses while a person's draft is open, or with nothing to draft from", async () => {
    const roleId = await newRole();
    await withWorkspace(app.db, { workspaceId: W.id, userId: W.members.recruiter.userId }, (s) =>
      insertRubricVersion(s, { roleId, createdBy: W.members.recruiter.userId, origin: "manual" }),
    );
    const open = await draft(W.members.recruiter, roleId);
    expect(open.status).toBe(409);
    const empty = await draft(W.members.recruiter, await newRole({ description: "" }));
    expect(empty.status).toBe(400);
  });

  it("needs roles.manage", async () => {
    const roleId = await newRole();
    expect((await draft(W.members.interviewer, roleId)).status).toBe(403);
    expect((await draft(W.members.hiring_manager, roleId)).status).toBe(403);
  });

  it("says clearly when the workspace's AI budget is used up (429, Req 5.5)", async () => {
    const roleId = await newRole();
    await withWorkspace(app.db, sys(), (s) =>
      setAiLimits(s, { dailyCostLimitUsd: 0.1, monthlyCostLimitUsd: 1, maxConcurrentRuns: 10 }),
    );
    const res = await draft(W.members.recruiter, roleId);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("AI_BUDGET_EXCEEDED");
    expect(res.body.error.message).toMatch(/write it by hand/);
    await withWorkspace(app.db, sys(), (s) =>
      setAiLimits(s, { dailyCostLimitUsd: 5, monthlyCostLimitUsd: 50, maxConcurrentRuns: 10 }),
    );
  });

  it("keeps an AI draft's sources through a manual save, dropping ones that no longer fit", async () => {
    const roleId = await newRole();
    const reqs = (
      await call(requirementsRoute.PUT, {
        as: W.members.recruiter,
        method: "PUT",
        params: { ...ws(), roleId },
        body: { requirements: [{ text: "PostgreSQL", priority: "must" }] },
      })
    ).body.requirements as { id: string }[];
    const version = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.recruiter.userId },
      (s) =>
        insertRubricVersion(s, { roleId, createdBy: W.members.recruiter.userId, origin: "ai" }),
    );
    const anchors = { below: "a", partially_meets: "b", meets: "c", exceeds: "d" };
    const res = await call(versionRoute.PUT, {
      as: W.members.recruiter,
      method: "PUT",
      params: { ...ws(), roleId, versionId: version.id },
      body: {
        competencies: [
          {
            name: "Database design",
            anchors,
            sources: [
              { kind: "requirement", requirementId: reqs[0]!.id },
              { kind: "requirement", requirementId: randomUUID() },
              { kind: "job_description", charStart: 7, charEnd: 26 },
              { kind: "job_description", charStart: 0, charEnd: 9_999 },
            ],
          },
        ],
      },
    });
    expect(res.status).toBe(200);
    const [c] = res.body.rubric.latest.competencies;
    expect(c.sources).toEqual([
      { kind: "requirement", requirementId: reqs[0]!.id, text: "PostgreSQL" },
      { kind: "job_description", charStart: 7, charEnd: 26, text: "PostgreSQL schemas " },
    ]);
    expect(res.body.rubric.latest.origin).toBe("ai");
  });
});
