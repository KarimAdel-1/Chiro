import {
  createDatabase,
  insertApplication,
  insertCandidate,
  listAuditEvents,
  listStages,
  updateRubricVersion,
  withWorkspace,
} from "@ii/database";
import { DEFAULT_STAGES } from "@ii/shared";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as stagesRoute from "@/app/api/v1/workspaces/[workspaceId]/pipeline-stages/route";
import * as requirementsRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/requirements/route";
import * as roleRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/route";
import * as draftAiRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/draft-with-ai/route";
import * as rubricRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/route";
import * as publishRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/publish/route";
import * as versionRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/route";
import * as versionsRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/route";
import * as rolesRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import { call, makeWorkspace, type WorkspaceFixture } from "./helpers";

/** Spec 04 task 5: roles, requirements, rubrics and pipeline stages through the API. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let W: WorkspaceFixture;
const competency = (name: string, weight = 1) => ({
  name,
  description: `${name} for the role`,
  indicators: ["Explains trade-offs"],
  anchors: {
    below: "Can't describe the basics",
    partially_meets: "Basic understanding",
    meets: "Solid, with examples",
    exceeds: "Compares approaches at scale",
  },
  defaultWeight: weight,
});

beforeAll(async () => {
  W = await makeWorkspace(app.db, "roles");
});
afterAll(async () => {
  await app.close();
});

const ws = () => ({ workspaceId: W.id });

async function createRoleAs(who: keyof WorkspaceFixture["members"], body: Record<string, unknown>) {
  return call(rolesRoute.POST, { as: W.members[who], method: "POST", params: ws(), body });
}

async function lastAudit(action: string) {
  return withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) =>
    (await listAuditEvents(s, { limit: 200 })).events.find((e) => e.action === action),
  );
}

describe("roles", () => {
  it("creates a role with hiring managers and audits it without the description", async () => {
    const res = await createRoleAs("recruiter", {
      title: "  Backend Engineer ",
      team: "Engineering",
      description: "Secret job description text",
      status: "open",
      hiringManagerIds: [W.members.hiring_manager.userId],
    });
    expect(res.status).toBe(201);
    expect(res.body.role).toMatchObject({
      title: "Backend Engineer",
      team: "Engineering",
      status: "open",
      counts: { applicants: 0, interviewing: 0, hired: 0 },
      competencies: [],
      requirements: [],
      hiringManagers: [{ userId: W.members.hiring_manager.userId }],
    });
    const event = await lastAudit("role.created");
    expect(event?.resourceId).toBe(res.body.role.id);
    expect(JSON.stringify(event?.metadata)).not.toContain("Secret");
  });

  it("stores the interview language; English by default; unknown codes refused (ADR-029)", async () => {
    const en = await createRoleAs("owner", { title: "Analyst" });
    expect(en.body.role.interviewLanguage).toBe("en");
    const es = await createRoleAs("owner", { title: "Analista de datos", interviewLanguage: "es" });
    expect(es.status).toBe(201);
    expect(es.body.role.interviewLanguage).toBe("es");
    const bad = await createRoleAs("owner", { title: "Analyst", interviewLanguage: "xx" });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.issues[0].path).toBe("interviewLanguage");
  });

  it("refuses hiring managers who don't have the hiring-manager role", async () => {
    const res = await createRoleAs("owner", {
      title: "Designer",
      hiringManagerIds: [W.members.recruiter.userId],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toBe("hiringManagerIds");
  });

  it("validates fields (400 with field paths)", async () => {
    const res = await createRoleAs("owner", { title: "x", status: "archived" });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["title", "status"]));
  });

  it("lists with status and search filters", async () => {
    await createRoleAs("owner", { title: "Paused 100%_role", status: "paused" });
    const paused = await call(rolesRoute.GET, {
      as: W.members.owner,
      params: ws(),
      path: "/api/v1/x?status=paused",
    });
    expect(paused.status).toBe(200);
    expect(paused.body.roles.every((r: { status: string }) => r.status === "paused")).toBe(true);
    // LIKE wildcards in the search are literal.
    const search = await call(rolesRoute.GET, {
      as: W.members.owner,
      params: ws(),
      path: "/api/v1/x?q=100%25_",
    });
    expect(search.body.roles.map((r: { title: string }) => r.title)).toEqual(["Paused 100%_role"]);
  });

  it("updates a role and audits only field names", async () => {
    const role = (await createRoleAs("owner", { title: "QA Engineer" })).body.role;
    const res = await call(roleRoute.PATCH, {
      as: W.members.recruiter,
      method: "PATCH",
      params: { ...ws(), roleId: role.id },
      body: { description: "Private text", status: "open" },
    });
    expect(res.status).toBe(200);
    expect(res.body.role).toMatchObject({ status: "open", description: "Private text" });
    const event = await lastAudit("role.updated");
    expect(event?.metadata).toEqual({ fields: ["description", "status"] });
  });

  it("derives card counts from real applications", async () => {
    const role = (await createRoleAs("owner", { title: "Data Engineer", status: "open" })).body
      .role;
    await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.owner.userId },
      async (s) => {
        const stages = await listStages(s);
        const by = (key: string) => stages.find((x) => x.key === key)!.id;
        for (const key of ["applied", "interview", "offer", "hired", "withdrawn"]) {
          const c = await insertCandidate(s, {
            fullName: `Cand ${key}`,
            createdBy: W.members.owner.userId,
          });
          await insertApplication(s, {
            candidateId: c.id,
            roleId: role.id,
            stageId: by(key),
            createdBy: W.members.owner.userId,
          });
        }
      },
    );
    const res = await call(roleRoute.GET, {
      as: W.members.owner,
      params: { ...ws(), roleId: role.id },
    });
    expect(res.body.role.counts).toEqual({ applicants: 5, interviewing: 2, hired: 1 });
  });
});

describe("hiring-manager scoping (D3)", () => {
  it("lists and opens only assigned roles; others are 404", async () => {
    const assigned = (
      await createRoleAs("owner", {
        title: "Assigned role",
        hiringManagerIds: [W.members.hiring_manager.userId],
      })
    ).body.role;
    const other = (await createRoleAs("owner", { title: "Unassigned role" })).body.role;

    const list = await call(rolesRoute.GET, { as: W.members.hiring_manager, params: ws() });
    expect(list.status).toBe(200);
    const ids = list.body.roles.map((r: { id: string }) => r.id);
    expect(ids).toContain(assigned.id);
    expect(ids).not.toContain(other.id);
    for (const r of list.body.roles) {
      expect(r.hiringManagers.map((m: { userId: string }) => m.userId)).toContain(
        W.members.hiring_manager.userId,
      );
    }

    const open = await call(roleRoute.GET, {
      as: W.members.hiring_manager,
      params: { ...ws(), roleId: assigned.id },
    });
    expect(open.status).toBe(200);
    for (const handler of [roleRoute.GET, rubricRoute.GET]) {
      const res = await call(handler, {
        as: W.members.hiring_manager,
        params: { ...ws(), roleId: other.id },
      });
      expect(res.status).toBe(404);
    }
  });

  it("hiring managers can't manage roles (403)", async () => {
    const res = await createRoleAs("hiring_manager", { title: "Nope" });
    expect(res.status).toBe(403);
  });

  it("interviewers have no role access (D2)", async () => {
    const res = await call(rolesRoute.GET, { as: W.members.interviewer, params: ws() });
    expect(res.status).toBe(403);
  });
});

describe("requirements", () => {
  it("replaces the ordered list, keeps IDs of kept items and audits counts", async () => {
    const role = (await createRoleAs("owner", { title: "Platform Engineer" })).body.role;
    const params = { ...ws(), roleId: role.id };
    const first = await call(requirementsRoute.PUT, {
      as: W.members.recruiter,
      method: "PUT",
      params,
      body: {
        requirements: [
          { text: "PostgreSQL", priority: "must" },
          { text: "Kubernetes", priority: "nice" },
          { text: "Terraform", priority: "nice" },
        ],
      },
    });
    expect(first.status).toBe(200);
    const [pg, k8s, tf] = first.body.requirements;

    const second = await call(requirementsRoute.PUT, {
      as: W.members.recruiter,
      method: "PUT",
      params,
      body: {
        requirements: [
          { id: tf.id, text: "Terraform", priority: "must" },
          { id: pg.id, text: "PostgreSQL 17", priority: "must" },
          { text: "Go", priority: "nice" },
        ],
      },
    });
    expect(second.status).toBe(200);
    const list = second.body.requirements;
    expect(list.map((r: { text: string }) => r.text)).toEqual(["Terraform", "PostgreSQL 17", "Go"]);
    expect(list[0].id).toBe(tf.id);
    expect(list[1].id).toBe(pg.id);
    expect(list.map((r: { id: string }) => r.id)).not.toContain(k8s.id);

    const event = await lastAudit("role.requirements_updated");
    expect(event?.metadata).toEqual({ before: 3, after: 3, must: 2 });
  });
});

describe("rubric versions", () => {
  it("draft → save → publish → new version copies → locked version refuses changes", async () => {
    const role = (await createRoleAs("owner", { title: "Rubric Role" })).body.role;
    const params = { ...ws(), roleId: role.id };
    const as = W.members.recruiter;

    const empty = await call(rubricRoute.GET, { as, params });
    expect(empty.body.rubric).toEqual({ latest: null, versions: [], aiDraft: null });

    const v1 = (await call(versionsRoute.POST, { as, method: "POST", params })).body.rubric.latest;
    expect(v1).toMatchObject({ version: 1, status: "draft", origin: "manual", competencies: [] });

    // Publishing an empty draft is refused.
    const emptyPublish = await call(publishRoute.POST, {
      as,
      method: "POST",
      params: { ...params, versionId: v1.id },
    });
    expect(emptyPublish.status).toBe(400);

    const saved = await call(versionRoute.PUT, {
      as,
      method: "PUT",
      params: { ...params, versionId: v1.id },
      body: { competencies: [competency("Database design", 3), competency("Communication")] },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.rubric.latest.competencies.map((c: { name: string }) => c.name)).toEqual([
      "Database design",
      "Communication",
    ]);

    // Only one open draft at a time.
    const second = await call(versionsRoute.POST, { as, method: "POST", params });
    expect(second.status).toBe(409);

    const published = await call(publishRoute.POST, {
      as,
      method: "POST",
      params: { ...params, versionId: v1.id },
    });
    expect(published.status).toBe(200);
    expect(published.body.rubric.latest).toMatchObject({ status: "published" });
    expect(await lastAudit("rubric.published")).toBeTruthy();

    // A published version can't be edited.
    const editPublished = await call(versionRoute.PUT, {
      as,
      method: "PUT",
      params: { ...params, versionId: v1.id },
      body: { competencies: [competency("Changed")] },
    });
    expect(editPublished.status).toBe(409);

    const v2res = await call(versionsRoute.POST, { as, method: "POST", params });
    expect(v2res.status).toBe(201);
    const v2 = v2res.body.rubric.latest;
    expect(v2).toMatchObject({ version: 2, status: "draft", origin: "copy" });
    expect(v2.competencies.map((c: { name: string; defaultWeight: number }) => c)).toEqual(
      saved.body.rubric.latest.competencies.map((c: Record<string, unknown>) => ({
        ...c,
        id: expect.any(String),
      })),
    );

    // The card shows the latest version's competencies.
    const card = await call(roleRoute.GET, { as, params });
    expect(card.body.role.competencies).toEqual([
      { name: "Database design", weight: 3 },
      { name: "Communication", weight: 1 },
    ]);

    // Phase 2 locks a version when an interview first uses it; then it's frozen.
    await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (s) =>
      updateRubricVersion(s, v2.id, { lockedAt: new Date() }),
    );
    const editLocked = await call(versionRoute.PUT, {
      as,
      method: "PUT",
      params: { ...params, versionId: v2.id },
      body: { competencies: [competency("Changed")] },
    });
    expect(editLocked.status).toBe(409);
    expect(editLocked.body.error.code).toBe("RUBRIC_LOCKED");

    const v3 = await call(versionsRoute.POST, { as, method: "POST", params });
    expect(v3.status).toBe(201);
    expect(v3.body.rubric.latest).toMatchObject({ version: 3, origin: "copy" });
    expect(v3.body.rubric.versions.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);
  });

  it("refuses a version ID from another role (404)", async () => {
    const a = (await createRoleAs("owner", { title: "Role A" })).body.role;
    const b = (await createRoleAs("owner", { title: "Role B" })).body.role;
    const as = W.members.owner;
    const vb = (
      await call(versionsRoute.POST, { as, method: "POST", params: { ...ws(), roleId: b.id } })
    ).body.rubric.latest;
    const res = await call(versionRoute.PUT, {
      as,
      method: "PUT",
      params: { ...ws(), roleId: a.id, versionId: vb.id },
      body: { competencies: [competency("X1")] },
    });
    expect(res.status).toBe(404);
  });

  it("refuses duplicate competency names (400)", async () => {
    const role = (await createRoleAs("owner", { title: "Dup Role" })).body.role;
    const as = W.members.owner;
    const v = (
      await call(versionsRoute.POST, { as, method: "POST", params: { ...ws(), roleId: role.id } })
    ).body.rubric.latest;
    const res = await call(versionRoute.PUT, {
      as,
      method: "PUT",
      params: { ...ws(), roleId: role.id, versionId: v.id },
      body: { competencies: [competency("Testing"), competency("testing")] },
    });
    expect(res.status).toBe(400);
  });
});

describe("pipeline stages", () => {
  it("lists the default stages in order", async () => {
    const res = await call(stagesRoute.GET, { as: W.members.hiring_manager, params: ws() });
    expect(res.status).toBe(200);
    expect(res.body.stages.map((s: { key: string }) => s.key)).toEqual(
      DEFAULT_STAGES.map((s) => s.key),
    );
  });

  it("only owners can change stages", async () => {
    const res = await call(stagesRoute.PUT, {
      as: W.members.recruiter,
      method: "PUT",
      params: ws(),
      body: { stages: [] },
    });
    expect(res.status).toBe(403);
  });

  it("renames, reorders, adds and archives unused stages; refuses removing a used one", async () => {
    const current = (await call(stagesRoute.GET, { as: W.members.owner, params: ws() })).body
      .stages as { id: string; key: string; label: string; kind: string }[];
    const keep = current.filter((s) => s.key !== "assessment");
    const renamed = keep.map((s) => (s.key === "screening" ? { ...s, label: "Phone screen" } : s));
    // Swap applied and screening, add a new stage before offer.
    const [applied, screening, ...rest] = renamed;
    const offerAt = rest.findIndex((s) => s.key === "offer");
    type StageInput = { id?: string; key: string; label: string; kind: string };
    const next = (
      [
        screening!,
        applied!,
        ...rest.slice(0, offerAt),
        { key: "reference_check", label: "Reference check", kind: "active" },
        ...rest.slice(offerAt),
      ] as StageInput[]
    ).map(({ id, key, label, kind }) => (id ? { id, key, label, kind } : { key, label, kind }));

    const res = await call(stagesRoute.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: { stages: next },
    });
    expect(res.status).toBe(200);
    expect(res.body.stages.map((s: { key: string }) => s.key)).toEqual([
      "screening",
      "applied",
      "interview",
      "reference_check",
      "offer",
      "hired",
      "not_selected",
      "withdrawn",
    ]);
    expect(res.body.stages[0].label).toBe("Phone screen");
    expect(await lastAudit("pipeline.stages_updated")).toMatchObject({
      metadata: { count: 8, added: 1, archived: 1 },
    });

    // "interview" has applications (from the counts test): it can't be removed.
    const withoutInterview = res.body.stages
      .filter((s: { key: string }) => s.key !== "interview")
      .map(({ id, key, label, kind }: Record<string, string>) => ({ id, key, label, kind }));
    const inUse = await call(stagesRoute.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: { stages: withoutInterview },
    });
    expect(inUse.status).toBe(409);
    expect(inUse.body.error.code).toBe("STAGE_IN_USE");

    // An archived key can't be reused, and existing keys can't change.
    const reuse = await call(stagesRoute.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: {
        stages: [
          ...res.body.stages.map(({ id, key, label, kind }: Record<string, string>) => ({
            id,
            key,
            label,
            kind,
          })),
          { key: "assessment", label: "Assessment", kind: "active" },
        ],
      },
    });
    expect(reuse.status).toBe(409);
    const rekey = await call(stagesRoute.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: {
        stages: res.body.stages.map(
          ({ id, key, label, kind }: Record<string, string>, i: number) => ({
            id,
            key: i === 0 ? "renamed_key" : key,
            label,
            kind,
          }),
        ),
      },
    });
    expect(rekey.status).toBe(400);
  });
});

describe("Draft with AI without AI configured", () => {
  it("refuses with a clear message and starts nothing (Req 5.5)", async () => {
    const roleId = (
      await createRoleAs("recruiter", {
        title: "No AI here",
        description: "Some text",
        status: "open",
      })
    ).body.role.id;
    const res = await call(draftAiRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: { ...ws(), roleId },
      body: { requestId: "00000000-0000-4000-8000-000000000001" },
    });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: "AI_NOT_CONFIGURED" });
    expect(res.body.error.message).toMatch(/by hand/);
  });
});
