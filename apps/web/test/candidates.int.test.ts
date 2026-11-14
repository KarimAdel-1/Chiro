import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDatabase,
  getApplication,
  listAuditEvents,
  listStageChanges,
  withWorkspace,
} from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as applicationsRoute from "@/app/api/v1/workspaces/[workspaceId]/applications/route";
import * as notesRoute from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/notes/route";
import * as stageRoute from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/stage/route";
import * as candidateRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/route";
import * as timelineRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/timeline/route";
import * as candidatesRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import * as stagesRoute from "@/app/api/v1/workspaces/[workspaceId]/pipeline-stages/route";
import * as rolesRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import { replaceStages } from "@/server/services/pipeline";
import { moveStage } from "@/server/services/stage-moves";
import { call, makeWorkspace, type Member, type WorkspaceFixture } from "./helpers";

/** Spec 04 task 6: candidates, applications, stage moves, notes and the timeline. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let W: WorkspaceFixture;
let visibleRoleId: string; // assigned to the hiring manager
let hiddenRoleId: string;
let stages: { id: string; key: string; label: string; kind: string }[];

const ws = () => ({ workspaceId: W.id });
const stage = (key: string) => stages.find((s) => s.key === key)!;

async function addCandidate(as: Member, body: Record<string, unknown>) {
  return call(candidatesRoute.POST, { as, method: "POST", params: ws(), body });
}
async function listAs(as: Member, query = "") {
  return call(candidatesRoute.GET, { as, params: ws(), path: `/api/v1/x${query}` });
}
async function move(as: Member, applicationId: string, body: Record<string, unknown>) {
  return call(stageRoute.POST, {
    as,
    method: "POST",
    params: { ...ws(), applicationId },
    body,
  });
}
async function audits(action: string) {
  return withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) =>
    (await listAuditEvents(s, { limit: 200 })).events.filter((e) => e.action === action),
  );
}

beforeAll(async () => {
  W = await makeWorkspace(app.db, "cands");
  const mk = async (title: string, hiringManagerIds: string[] = []) =>
    (
      await call(rolesRoute.POST, {
        as: W.members.owner,
        method: "POST",
        params: ws(),
        body: { title, status: "open", hiringManagerIds },
      })
    ).body.role.id as string;
  visibleRoleId = await mk("Frontend Engineer", [W.members.hiring_manager.userId]);
  hiddenRoleId = await mk("Finance Analyst");
  stages = (await call(stagesRoute.GET, { as: W.members.owner, params: ws() })).body.stages;
});
afterAll(async () => {
  await app.close();
});

describe("candidates", () => {
  it("adds a candidate with an application in the first active stage, audited without PII", async () => {
    const res = await addCandidate(W.members.recruiter, {
      fullName: "Ada Example",
      email: "  Ada.Example@Mail.TEST ",
      links: ["https://example.test/ada"],
      roleId: visibleRoleId,
      gender: "should be dropped",
    });
    expect(res.status).toBe(201);
    const c = res.body.candidate;
    expect(c).toMatchObject({
      fullName: "Ada Example",
      email: "ada.example@mail.test",
      links: ["https://example.test/ada"],
      documents: [],
      profile: null,
    });
    expect(c).not.toHaveProperty("gender");
    expect(c.applications).toHaveLength(1);
    expect(c.applications[0]).toMatchObject({ roleId: visibleRoleId, stage: { key: "applied" } });

    const events = [
      ...(await audits("candidate.created")),
      ...(await audits("application.created")),
    ];
    expect(events.length).toBeGreaterThanOrEqual(2);
    for (const e of events) {
      // Compare with the real values: a pattern like /ada/i also matches hex in random UUIDs.
      const text = JSON.stringify(e.metadata).toLowerCase();
      for (const pii of ["ada example", "ada.example@mail.test", "example.test/ada"]) {
        expect(text).not.toContain(pii);
      }
    }
  });

  it("refuses an unknown role (404) and an invalid link (400)", async () => {
    const unknown = await addCandidate(W.members.recruiter, {
      fullName: "No Role",
      roleId: "00000000-0000-4000-8000-000000000000",
    });
    expect(unknown.status).toBe(404);
    const badLink = await addCandidate(W.members.recruiter, {
      fullName: "Bad Link",
      links: ["javascript:alert(1)"],
    });
    expect(badLink.status).toBe(400);
  });

  it("lists one row per application plus candidates without one; filters and counts", async () => {
    const both = (
      await addCandidate(W.members.owner, { fullName: "Grace Twoapps", roleId: visibleRoleId })
    ).body.candidate;
    const second = await call(applicationsRoute.POST, {
      as: W.members.owner,
      method: "POST",
      params: ws(),
      body: { candidateId: both.id, roleId: hiddenRoleId },
    });
    expect(second.status).toBe(201);
    await addCandidate(W.members.owner, { fullName: "Lonely Noapp" });

    const all = await listAs(W.members.owner);
    expect(all.status).toBe(200);
    const grace = all.body.rows.filter((r: { fullName: string }) => r.fullName === "Grace Twoapps");
    expect(
      grace.map((r: { application: { roleId: string } }) => r.application.roleId).sort(),
    ).toEqual([visibleRoleId, hiddenRoleId].sort());
    const lonely = all.body.rows.find((r: { fullName: string }) => r.fullName === "Lonely Noapp");
    expect(lonely.application).toBeNull();
    expect(all.body.counts.withoutApplication).toBeGreaterThanOrEqual(1);
    expect(all.body.counts.byStage.applied).toBeGreaterThanOrEqual(3);
    expect(all.body.pageSize).toBe(25);

    const byRole = await listAs(W.members.owner, `?role=${hiddenRoleId}`);
    expect(byRole.body.rows.map((r: { fullName: string }) => r.fullName)).toEqual([
      "Grace Twoapps",
    ]);
    const search = await listAs(W.members.owner, "?q=finance");
    expect(
      search.body.rows.every((r: { application: { roleTitle: string } | null }) =>
        r.application?.roleTitle.includes("Finance"),
      ),
    ).toBe(true);
    const byStage = await listAs(W.members.owner, "?stage=offer");
    expect(byStage.body.rows).toEqual([]);
  });

  it("refuses a duplicate application (409)", async () => {
    const c = (await addCandidate(W.members.owner, { fullName: "Dup Cand", roleId: visibleRoleId }))
      .body.candidate;
    const res = await call(applicationsRoute.POST, {
      as: W.members.owner,
      method: "POST",
      params: ws(),
      body: { candidateId: c.id, roleId: visibleRoleId },
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DUPLICATE_APPLICATION");
  });

  it("updates a candidate and audits field names only", async () => {
    const c = (await addCandidate(W.members.owner, { fullName: "Edit Me" })).body.candidate;
    const res = await call(candidateRoute.PATCH, {
      as: W.members.recruiter,
      method: "PATCH",
      params: { ...ws(), candidateId: c.id },
      body: { location: "Lisbon", email: "EDIT@me.test" },
    });
    expect(res.status).toBe(200);
    expect(res.body.candidate).toMatchObject({ location: "Lisbon", email: "edit@me.test" });
    const [event] = (await audits("candidate.updated")).filter((e) => e.resourceId === c.id);
    expect(event?.metadata).toEqual({ fields: ["email", "location"] });
  });

  it("deletes a candidate with their applications and history; only managers may", async () => {
    const c = (
      await addCandidate(W.members.owner, { fullName: "Delete Me", roleId: visibleRoleId })
    ).body.candidate;
    const appId = c.applications[0].id;
    const params = { ...ws(), candidateId: c.id };

    const hm = await call(candidateRoute.DELETE, {
      as: W.members.hiring_manager,
      method: "DELETE",
      params,
    });
    expect(hm.status).toBe(403);

    const res = await call(candidateRoute.DELETE, {
      as: W.members.recruiter,
      method: "DELETE",
      params,
    });
    expect(res.status).toBe(204);
    expect((await call(candidateRoute.GET, { as: W.members.owner, params })).status).toBe(404);
    await withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) => {
      expect(await getApplication(s, appId)).toBeNull();
      expect(await listStageChanges(s, [appId])).toEqual([]);
    });
    const [event] = (await audits("candidate.deleted")).filter((e) => e.resourceId === c.id);
    expect(event?.metadata).toEqual({ documents: 0 });
  });
});

describe("stage moves (Req 10)", () => {
  it("moves, records history and audit; same stage → 409; unknown stage → 404", async () => {
    const c = (
      await addCandidate(W.members.owner, { fullName: "Mover One", roleId: visibleRoleId })
    ).body.candidate;
    const appId = c.applications[0].id;

    const res = await move(W.members.recruiter, appId, {
      toStageId: stage("screening").id,
      note: "Strong portfolio",
    });
    expect(res.status).toBe(200);
    expect(res.body.application.stageId).toBe(stage("screening").id);

    const same = await move(W.members.recruiter, appId, { toStageId: stage("screening").id });
    expect(same.status).toBe(409);
    expect(same.body.error.code).toBe("STAGE_UNCHANGED");

    const unknown = await move(W.members.recruiter, appId, {
      toStageId: "00000000-0000-4000-8000-000000000000",
    });
    expect(unknown.status).toBe(404);

    await withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) => {
      const changes = await listStageChanges(s, [appId]);
      expect(changes.map((x) => x.toStageId)).toEqual([stage("screening").id, stage("applied").id]);
      expect(changes[0]!.note).toBe("Strong portfolio");
      expect(changes[0]!.changedBy).toBe(W.members.recruiter.userId);
    });
    const [event] = (await audits("application.stage_changed")).filter(
      (e) => e.resourceId === appId,
    );
    expect(event?.metadata).toMatchObject({
      fromStageId: stage("applied").id,
      toStageId: stage("screening").id,
      withNote: true,
    });
    expect(JSON.stringify(event?.metadata)).not.toContain("portfolio");
  });

  it("writes nothing when the transaction rolls back", async () => {
    const c = (
      await addCandidate(W.members.owner, { fullName: "Rollback One", roleId: visibleRoleId })
    ).body.candidate;
    const appId = c.applications[0].id;
    await expect(
      withWorkspace(app.db, { workspaceId: W.id, userId: W.members.owner.userId }, async (s) => {
        await moveStage(s, "owner", appId, { toStageId: stage("offer").id });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    await withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) => {
      expect((await getApplication(s, appId))?.stageId).toBe(stage("applied").id);
      expect(await listStageChanges(s, [appId])).toHaveLength(1);
    });
    const moved = (await audits("application.stage_changed")).filter((e) => e.resourceId === appId);
    expect(moved).toEqual([]);
  });

  it("a stage can't be archived while an application is being moved into it", async () => {
    // Add a temporary stage, then remove it while a move into it is still uncommitted.
    const current = (await call(stagesRoute.GET, { as: W.members.owner, params: ws() })).body
      .stages as typeof stages;
    const body = (list: typeof stages) => ({
      stages: list.map((s) => ({
        id: s.id,
        key: s.key,
        label: s.label,
        kind: s.kind as "active" | "hired" | "closed",
      })),
    });
    const added = await call(stagesRoute.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: {
        stages: [
          ...body(current).stages,
          { key: "race_check", label: "Race check", kind: "active" },
        ],
      },
    });
    expect(added.status).toBe(200);
    const extra = (added.body.stages as typeof stages).find((s) => s.key === "race_check")!;
    const c = (
      await addCandidate(W.members.owner, { fullName: "Race Mover", roleId: visibleRoleId })
    ).body.candidate;

    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let moved!: () => void;
    const movedInTx = new Promise<void>((r) => (moved = r));
    const mover = withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.owner.userId },
      async (s) => {
        await moveStage(s, "owner", c.applications[0].id, { toStageId: extra.id });
        moved();
        await held; // keep the move uncommitted
      },
    );
    await movedInTx;
    const archiver = withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.owner.userId },
      (s) => replaceStages(s, body(current)),
    ).then(
      () => "archived",
      (e: { code?: string }) => e.code ?? "error",
    );
    await new Promise((r) => setTimeout(r, 200)); // the archiver must be waiting on the stage lock
    release();
    await mover;
    expect(await archiver).toBe("STAGE_IN_USE");
  });

  it("hiring managers move on their roles only; interviewers can't move", async () => {
    const visible = (
      await addCandidate(W.members.owner, { fullName: "HM Visible", roleId: visibleRoleId })
    ).body.candidate.applications[0].id;
    const hidden = (
      await addCandidate(W.members.owner, { fullName: "HM Hidden", roleId: hiddenRoleId })
    ).body.candidate.applications[0].id;
    const to = { toStageId: stage("interview").id };
    expect((await move(W.members.hiring_manager, visible, to)).status).toBe(200);
    expect((await move(W.members.hiring_manager, hidden, to)).status).toBe(404);
    expect((await move(W.members.interviewer, visible, to)).status).toBe(403);
  });

  it("the stage-move service is reachable only from its HTTP route (no AI/job path)", async () => {
    const repo = fileURLToPath(new URL("../../../", import.meta.url));
    const roots = ["apps", "packages", "evals"].map((d) => join(repo, d));
    const sources: { file: string; text: string }[] = [];
    async function walk(dir: string) {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name === "node_modules" || e.name === ".next" || e.name.startsWith(".")) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (/\.(ts|tsx|mts|js|mjs)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
          sources.push({
            file: relative(repo, p).replaceAll("\\", "/"),
            text: await readFile(p, "utf8"),
          });
        }
      }
    }
    for (const root of roots) await walk(root);
    expect(sources.length).toBeGreaterThan(50);

    // Any import of the module, absolute or relative ("@/server/services/stage-moves",
    // "./stage-moves", "../services/stage-moves.ts", dynamic import()).
    const importers = sources
      .filter((s) => /["'`][^"'`]*\bstage-moves(?:\.[cm]?[jt]sx?)?["'`]/.test(s.text))
      .map((s) => s.file);
    expect(importers).toEqual([
      "apps/web/src/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/stage/route.ts",
    ]);

    const outsideDb = sources.filter((s) => !s.file.startsWith("packages/database/src/"));
    const repoUsers = outsideDb
      .filter((s) => /\bmoveApplicationStage\b/.test(s.text))
      .map((s) => s.file);
    expect(repoUsers).toEqual(["apps/web/src/server/services/stage-moves.ts"]);

    // Nothing outside the repository layer writes the applications table or a stage column
    // directly (Drizzle update or raw SQL), so the service above is the only way to move.
    const directWriters = outsideDb
      .filter(
        (s) =>
          /\.update\(\s*(?:schema\.)?applications\b/.test(s.text) ||
          /\bUPDATE\s+(?:"?public"?\.)?"?applications"?\b/i.test(s.text) ||
          /\bstage_id\s*=/i.test(s.text),
      )
      .map((s) => s.file);
    expect(directWriters).toEqual([]);
  });
});

describe("hiring-manager scoping and notes", () => {
  it("lists and opens only candidates on assigned roles; shows only visible applications", async () => {
    const both = (
      await addCandidate(W.members.owner, { fullName: "Scoped Both", roleId: visibleRoleId })
    ).body.candidate;
    await call(applicationsRoute.POST, {
      as: W.members.owner,
      method: "POST",
      params: ws(),
      body: { candidateId: both.id, roleId: hiddenRoleId },
    });
    const hiddenOnly = (
      await addCandidate(W.members.owner, { fullName: "Scoped Hidden", roleId: hiddenRoleId })
    ).body.candidate;

    const list = await listAs(W.members.hiring_manager);
    expect(list.status).toBe(200);
    for (const r of list.body.rows) expect(r.application?.roleId).toBe(visibleRoleId);
    expect(list.body.counts.withoutApplication).toBe(0);
    const names = list.body.rows.map((r: { fullName: string }) => r.fullName);
    expect(names).toContain("Scoped Both");
    expect(names).not.toContain("Scoped Hidden");
    expect(names).not.toContain("Lonely Noapp");

    const detail = await call(candidateRoute.GET, {
      as: W.members.hiring_manager,
      params: { ...ws(), candidateId: both.id },
    });
    expect(detail.status).toBe(200);
    expect(detail.body.candidate.applications.map((a: { roleId: string }) => a.roleId)).toEqual([
      visibleRoleId,
    ]);
    for (const handler of [candidateRoute.GET, timelineRoute.GET]) {
      const res = await call(handler, {
        as: W.members.hiring_manager,
        params: { ...ws(), candidateId: hiddenOnly.id },
      });
      expect(res.status).toBe(404);
    }
  });

  it("notes and stage changes appear on the timeline, newest first", async () => {
    const c = (
      await addCandidate(W.members.owner, { fullName: "Timeline Tess", roleId: visibleRoleId })
    ).body.candidate;
    const appId = c.applications[0].id;
    await move(W.members.recruiter, appId, {
      toStageId: stage("screening").id,
      note: "Call booked",
    });
    const note = await call(notesRoute.POST, {
      as: W.members.hiring_manager,
      method: "POST",
      params: { ...ws(), applicationId: appId },
      body: { body: "Looks like a fit for the team's needs" },
    });
    expect(note.status).toBe(201);

    const res = await call(timelineRoute.GET, {
      as: W.members.hiring_manager,
      params: { ...ws(), candidateId: c.id },
    });
    expect(res.status).toBe(200);
    const kinds = res.body.events.map((e: { kind: string }) => e.kind);
    expect(kinds).toEqual(["note", "stage_changed", "application_created", "candidate_added"]);
    expect(res.body.events[1]).toMatchObject({
      fromLabel: "Applied",
      toLabel: "Screening",
      note: "Call booked",
      roleTitle: "Frontend Engineer",
    });
    expect(res.body.events[0].body).toBe("Looks like a fit for the team's needs");
    const [event] = (await audits("application.note_added")).filter((e) => e.resourceId === appId);
    expect(JSON.stringify(event?.metadata)).not.toContain("Looks like a fit");
  });

  it("refuses notes on applications the hiring manager can't see (404)", async () => {
    const hidden = (
      await addCandidate(W.members.owner, { fullName: "Note Hidden", roleId: hiddenRoleId })
    ).body.candidate.applications[0].id;
    const res = await call(notesRoute.POST, {
      as: W.members.hiring_manager,
      method: "POST",
      params: { ...ws(), applicationId: hidden },
      body: { body: "Hello" },
    });
    expect(res.status).toBe(404);
  });
});
