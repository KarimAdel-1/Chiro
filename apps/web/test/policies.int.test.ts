import { randomUUID } from "node:crypto";
import { createDatabase, listAuditEvents, withWorkspace } from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as workspacePolicy from "@/app/api/v1/workspaces/[workspaceId]/policy/route";
import * as rolePolicy from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/policy/route";
import { call, makeWorkspace, type WorkspaceFixture } from "./helpers";
import { makeRole, type RoleSetup } from "./interview-fixtures";

/** Spec 03 task 3.6: policy versions, who may edit (D6), who may read, audit. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let W: WorkspaceFixture;
let role: RoleSetup;
let hiddenRole: RoleSetup;

const wsBody = (over: Record<string, unknown> = {}) => ({
  coverageThreshold: 0.7,
  knockOuts: [{ id: randomUUID(), text: "Right to work in the EU" }],
  languages: [{ id: randomUUID(), language: "English", level: "C1" }],
  rules: [{ id: randomUUID(), text: "Ask about on-call experience" }],
  recruitersCanEdit: false,
  baseVersion: 0,
  ...over,
});

beforeAll(async () => {
  W = await makeWorkspace(app.db, "pol");
  role = await makeRole(W, { hiringManagerIds: [W.members.hiring_manager.userId] });
  hiddenRole = await makeRole(W, { title: "Designer" });
});

afterAll(async () => {
  await app.close();
});

const putWs = (as: WorkspaceFixture["members"][keyof WorkspaceFixture["members"]], body: unknown) =>
  call(workspacePolicy.PUT, { as, method: "PUT", params: { workspaceId: W.id }, body });

describe("workspace policy", () => {
  it("defaults before the first save; the owner saves version 1; audited with the version only", async () => {
    const before = await call(workspacePolicy.GET, {
      as: W.members.interviewer,
      params: { workspaceId: W.id },
    });
    expect(before.status).toBe(200);
    expect(before.body.policy).toMatchObject({
      version: 0,
      coverageThreshold: 0.6,
      canEdit: false,
    });

    const saved = await putWs(W.members.owner, wsBody());
    expect(saved.status).toBe(200);
    expect(saved.body.policy).toMatchObject({ version: 1, coverageThreshold: 0.7, canEdit: true });
    expect(saved.body.policy.history[0]).toMatchObject({ version: 1 });

    const audit = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) =>
      (await listAuditEvents(s, { limit: 50 })).events.find((e) => e.action === "policy.updated"),
    );
    expect(audit?.metadata).toEqual({ level: "workspace", version: 1 });
    expect(JSON.stringify(audit?.metadata)).not.toContain("on-call");
  });

  it("a stale base version is a conflict; nothing is saved", async () => {
    const res = await putWs(W.members.owner, wsBody({ baseVersion: 0 }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("recruiters edit only when the owner allows it, and never flip the switch", async () => {
    expect((await putWs(W.members.recruiter, wsBody({ baseVersion: 1 }))).status).toBe(403);
    expect(
      (await putWs(W.members.owner, wsBody({ baseVersion: 1, recruitersCanEdit: true }))).status,
    ).toBe(200);
    const ok = await putWs(
      W.members.recruiter,
      wsBody({ baseVersion: 2, recruitersCanEdit: true }),
    );
    expect(ok.status).toBe(200);
    expect(ok.body.policy).toMatchObject({ version: 3, canChangeRecruiterSwitch: false });
    expect(
      (await putWs(W.members.recruiter, wsBody({ baseVersion: 3, recruitersCanEdit: false })))
        .status,
    ).toBe(403);
    for (const m of [W.members.hiring_manager, W.members.interviewer])
      expect((await putWs(m, wsBody({ baseVersion: 3, recruitersCanEdit: true }))).status).toBe(
        403,
      );
  });

  it("rejects invalid input (threshold step, CEFR level)", async () => {
    expect(
      (await putWs(W.members.owner, wsBody({ baseVersion: 3, coverageThreshold: 0.62 }))).status,
    ).toBe(400);
    expect(
      (
        await putWs(
          W.members.owner,
          wsBody({
            baseVersion: 3,
            languages: [{ id: randomUUID(), language: "German", level: "fluent" }],
          }),
        )
      ).status,
    ).toBe(400);
  });
});

describe("role policy", () => {
  const params = () => ({ workspaceId: W.id, roleId: role.roleId });
  const body = (over: Record<string, unknown> = {}) => ({
    weights: { [role.competencyId]: 3 },
    mustHaves: [role.mustId, role.niceId],
    knockOuts: [{ id: randomUUID(), text: "Holds an AWS certification" }],
    languages: [],
    rules: [],
    baseVersion: 0,
    ...over,
  });

  it("the owner saves; the effective policy combines both levels", async () => {
    const res = await call(rolePolicy.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: params(),
      body: body(),
    });
    expect(res.status).toBe(200);
    const p = res.body.policy;
    expect(p.policy.version).toBe(1);
    expect(p.effective.weights).toEqual({ [role.competencyId]: 3 });
    expect(p.effective.mustHaves).toEqual([role.mustId, role.niceId]);
    expect(p.effective.knockOuts.map((k: { text: string }) => k.text)).toEqual([
      "Right to work in the EU",
      "Holds an AWS certification",
    ]);
    expect(p.effective.coverageThreshold).toBe(0.7);
    expect(p.effective.version).toBe("3.1");
  });

  it("refuses weights or must-haves that aren't this role's", async () => {
    for (const over of [
      { weights: { [randomUUID()]: 2 }, baseVersion: 1 },
      { mustHaves: [hiddenRole.mustId], baseVersion: 1 },
    ]) {
      const res = await call(rolePolicy.PUT, {
        as: W.members.owner,
        method: "PUT",
        params: params(),
        body: body(over),
      });
      expect(res.status).toBe(400);
    }
  });

  it("hiring managers read assigned roles only; interviewers can't read role policy", async () => {
    expect(
      (await call(rolePolicy.GET, { as: W.members.hiring_manager, params: params() })).status,
    ).toBe(200);
    expect(
      (
        await call(rolePolicy.GET, {
          as: W.members.hiring_manager,
          params: { workspaceId: W.id, roleId: hiddenRole.roleId },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(rolePolicy.GET, { as: W.members.interviewer, params: params() })).status,
    ).toBe(403);
    expect(
      (
        await call(rolePolicy.PUT, {
          as: W.members.hiring_manager,
          method: "PUT",
          params: params(),
          body: body({ baseVersion: 1 }),
        })
      ).status,
    ).toBe(403);
  });
});
