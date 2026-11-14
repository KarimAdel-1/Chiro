import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDatabase,
  getWorkspace,
  listAuditEvents,
  insertDocument,
  listCandidateRows,
  listCompetencies,
  listDocuments,
  listMembers,
  listNotes,
  listPendingInvitations,
  listStageChanges,
  listRequirements,
  listRoles,
  listRubricVersions,
  listStages,
  withWorkspace,
} from "@ii/database";
import { can, CV_MIME, type Permission } from "@ii/shared";
import { makePdf } from "@ii/shared/testing/cv-fixtures";
import { buildKey } from "@ii/storage";
import * as documentUrl from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/documents/[documentId]/url/route";
import * as documents from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/documents/route";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as audit from "@/app/api/v1/workspaces/[workspaceId]/audit-events/route";
import * as invitation from "@/app/api/v1/workspaces/[workspaceId]/invitations/[invitationId]/route";
import * as notes from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/notes/route";
import * as stageMove from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/stage/route";
import * as applications from "@/app/api/v1/workspaces/[workspaceId]/applications/route";
import * as candidate from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/route";
import * as timeline from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/timeline/route";
import * as candidates from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import * as invitations from "@/app/api/v1/workspaces/[workspaceId]/invitations/route";
import * as member from "@/app/api/v1/workspaces/[workspaceId]/members/[membershipId]/route";
import * as members from "@/app/api/v1/workspaces/[workspaceId]/members/route";
import * as stages from "@/app/api/v1/workspaces/[workspaceId]/pipeline-stages/route";
import * as requirements from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/requirements/route";
import * as role from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/route";
import * as draftWithAi from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/draft-with-ai/route";
import * as rubric from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/route";
import * as profileReview from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/profile/route";
import * as publish from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/publish/route";
import * as rubricVersion from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/route";
import * as rubricVersions from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/route";
import * as roles from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import * as workspace from "@/app/api/v1/workspaces/[workspaceId]/route";
import type { RouteHandler } from "@/server/api/with-api";
import { setMailerForTests } from "@/server/email";
import { MemoryMailer } from "@/server/email/mailer";
import { call, makeWorkspace, newUser, type TestUser, type WorkspaceFixture } from "./helpers";

/**
 * Task 7 / Req 8.5: tenant isolation for EVERY workspace-scoped endpoint.
 *  - a member of A using B's IDs gets 404 and B is unchanged;
 *  - a member of A using A's workspace with B's resource IDs gets 404 and B is unchanged;
 *  - a non-member gets 404;
 *  - a member of B without the permission gets 403.
 */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let A: WorkspaceFixture;
let B: WorkspaceFixture;
let bInvitationId: string;
let bRoleId: string;
let bVersionId: string;
let bCandidateId: string;
let bApplicationId: string;
let bStageId: string;
let bDocumentId: string;

type Ids = {
  workspaceId: string;
  membershipId: string;
  invitationId: string;
  roleId: string;
  versionId: string;
  candidateId: string;
  applicationId: string;
  stageId: string;
  documentId: string;
};

const competency = (name: string) => ({
  name,
  anchors: { below: "b", partially_meets: "p", meets: "m", exceeds: "e" },
});

type Endpoint = {
  /** Route file (relative to app/api/v1) and method: used to prove the table is complete. */
  route: string;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  handler: RouteHandler;
  permission: Permission;
  params: (ids: Ids) => Record<string, string>;
  body?: (ids: Ids) => unknown;
  /** Uses resource IDs beyond the workspace (so "A's workspace + B's resource" applies). */
  hasResource?: boolean;
  /** Extra request headers (raw-body uploads set their content type here). */
  headers?: Record<string, string>;
};

const endpoints: Endpoint[] = [
  {
    route: "workspaces/[workspaceId]/route.ts",
    method: "GET",
    handler: workspace.GET,
    permission: "workspace.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/route.ts",
    method: "PATCH",
    handler: workspace.PATCH,
    permission: "workspace.update",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ name: "Taken Over" }),
  },
  {
    route: "workspaces/[workspaceId]/members/route.ts",
    method: "GET",
    handler: members.GET,
    permission: "members.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/members/[membershipId]/route.ts",
    method: "PATCH",
    handler: member.PATCH,
    permission: "members.update_role",
    params: (i) => ({ workspaceId: i.workspaceId, membershipId: i.membershipId }),
    body: () => ({ role: "owner" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/members/[membershipId]/route.ts",
    method: "DELETE",
    handler: member.DELETE,
    permission: "members.remove",
    params: (i) => ({ workspaceId: i.workspaceId, membershipId: i.membershipId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/invitations/route.ts",
    method: "GET",
    handler: invitations.GET,
    permission: "members.invite",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/invitations/route.ts",
    method: "POST",
    handler: invitations.POST,
    permission: "members.invite",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ email: newUser("intruder-invite").email, role: "owner" }),
  },
  {
    route: "workspaces/[workspaceId]/invitations/[invitationId]/route.ts",
    method: "DELETE",
    handler: invitation.DELETE,
    permission: "invitations.revoke",
    params: (i) => ({ workspaceId: i.workspaceId, invitationId: i.invitationId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/audit-events/route.ts",
    method: "GET",
    handler: audit.GET,
    permission: "audit.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  // Spec 04 task 5: stages, roles, requirements, rubrics.
  {
    route: "workspaces/[workspaceId]/pipeline-stages/route.ts",
    method: "GET",
    handler: stages.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/pipeline-stages/route.ts",
    method: "PUT",
    handler: stages.PUT,
    permission: "workspace.update",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({
      stages: [
        { key: "intruder_a", label: "A", kind: "active" },
        { key: "intruder_b", label: "B", kind: "closed" },
      ],
    }),
  },
  {
    route: "workspaces/[workspaceId]/roles/route.ts",
    method: "GET",
    handler: roles.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/roles/route.ts",
    method: "POST",
    handler: roles.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: () => ({ title: "Intruder role" }),
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/route.ts",
    method: "GET",
    handler: role.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/route.ts",
    method: "PATCH",
    handler: role.PATCH,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: () => ({ title: "Taken Over", status: "paused" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/requirements/route.ts",
    method: "PUT",
    handler: requirements.PUT,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: () => ({ requirements: [{ text: "Intruder", priority: "must" }] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/route.ts",
    method: "GET",
    handler: rubric.GET,
    permission: "roles.read",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/versions/route.ts",
    method: "POST",
    handler: rubricVersions.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/route.ts",
    method: "PUT",
    handler: rubricVersion.PUT,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId, versionId: i.versionId }),
    body: () => ({ competencies: [competency("Intruder")] }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/publish/route.ts",
    method: "POST",
    handler: publish.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId, versionId: i.versionId }),
    hasResource: true,
  },
  // Spec 04 task 11: AI rubric drafting (AI is off in this file: refused before or after the
  // resource check, never starting a run on B's role).
  {
    route: "workspaces/[workspaceId]/roles/[roleId]/rubric/draft-with-ai/route.ts",
    method: "POST",
    handler: draftWithAi.POST,
    permission: "roles.manage",
    params: (i) => ({ workspaceId: i.workspaceId, roleId: i.roleId }),
    body: () => ({ requestId: "00000000-0000-4000-8000-0000000000aa" }),
    hasResource: true,
  },
  // Spec 04 task 12.2: profile review.
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/profile/route.ts",
    method: "PUT",
    handler: profileReview.PUT,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    body: () => ({
      basedOnVersion: 1,
      profile: { skills: [], experience: [], education: [], claims: [] },
    }),
    hasResource: true,
  },
  // Spec 04 task 6: candidates, applications, stage moves, notes, timeline.
  {
    route: "workspaces/[workspaceId]/candidates/route.ts",
    method: "GET",
    handler: candidates.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId }),
  },
  {
    route: "workspaces/[workspaceId]/candidates/route.ts",
    method: "POST",
    handler: candidates.POST,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    // Applying to B's role from A's workspace must fail too.
    body: (i) => ({ fullName: "Intruder Candidate", roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/route.ts",
    method: "GET",
    handler: candidate.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/route.ts",
    method: "PATCH",
    handler: candidate.PATCH,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    body: () => ({ fullName: "Taken Over" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/route.ts",
    method: "DELETE",
    handler: candidate.DELETE,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/timeline/route.ts",
    method: "GET",
    handler: timeline.GET,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/route.ts",
    method: "POST",
    handler: applications.POST,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId }),
    body: (i) => ({ candidateId: i.candidateId, roleId: i.roleId }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/[applicationId]/stage/route.ts",
    method: "POST",
    handler: stageMove.POST,
    permission: "pipeline.move",
    params: (i) => ({ workspaceId: i.workspaceId, applicationId: i.applicationId }),
    body: (i) => ({ toStageId: i.stageId, note: "Intruder" }),
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/applications/[applicationId]/notes/route.ts",
    method: "POST",
    handler: notes.POST,
    permission: "candidates.read",
    params: (i) => ({ workspaceId: i.workspaceId, applicationId: i.applicationId }),
    body: () => ({ body: "Intruder note" }),
    hasResource: true,
  },
  // Spec 04 task 7: CV upload (raw body) and the signed view link.
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/documents/route.ts",
    method: "POST",
    handler: documents.POST,
    permission: "candidates.manage",
    params: (i) => ({ workspaceId: i.workspaceId, candidateId: i.candidateId }),
    body: () => makePdf(["Intruder CV"]),
    headers: { "content-type": CV_MIME.pdf },
    hasResource: true,
  },
  {
    route: "workspaces/[workspaceId]/candidates/[candidateId]/documents/[documentId]/url/route.ts",
    method: "GET",
    handler: documentUrl.GET,
    permission: "candidates.read",
    params: (i) => ({
      workspaceId: i.workspaceId,
      candidateId: i.candidateId,
      documentId: i.documentId,
    }),
    hasResource: true,
  },
];

/** Everything about B that an attack could change. */
async function snapshotB() {
  return withWorkspace(app.db, { workspaceId: B.id, userId: null }, async (s) => ({
    name: (await getWorkspace(s))?.name,
    members: (await listMembers(s)).map((m) => `${m.membershipId}:${m.role}`).sort(),
    invitations: (await listPendingInvitations(s)).map((i) => i.id).sort(),
    audit: (await listAuditEvents(s, { limit: 200 })).events.length,
    stages: (await listStages(s, { includeArchived: true }))
      .map((x) => `${x.id}:${x.key}:${x.label}:${x.kind}:${x.position}:${x.archivedAt !== null}`)
      .sort(),
    roles: (await listRoles(s)).map((r) => `${r.id}:${r.title}:${r.status}`).sort(),
    requirements: (await listRequirements(s, bRoleId)).map((r) => `${r.id}:${r.text}`),
    versions: (await listRubricVersions(s, bRoleId)).map((v) => `${v.id}:${v.status}`),
    competencies: (await listCompetencies(s, [bVersionId])).map((c) => c.name),
    candidates: (await listCandidateRows(s, { visibleIds: null, limit: 500, offset: 0 })).rows
      .map((r) => `${r.candidateId}:${r.fullName}:${r.applicationId}:${r.stageId}`)
      .sort(),
    stageChanges: (await listStageChanges(s, [bApplicationId])).length,
    documents: (await listDocuments(s, bCandidateId)).map((d) => `${d.id}:${d.status}`),
    notes: (await listNotes(s, [bApplicationId])).length,
  }));
}

function run(ep: Endpoint, as: TestUser, ids: Ids) {
  return call(ep.handler, {
    as,
    method: ep.method,
    params: ep.params(ids),
    body: ep.body?.(ids),
    headers: ep.headers,
  });
}

beforeAll(async () => {
  setMailerForTests(new MemoryMailer());
  A = await makeWorkspace(app.db, "tenant-a");
  B = await makeWorkspace(app.db, "tenant-b");
  const inv = await call(invitations.POST, {
    as: B.members.owner,
    method: "POST",
    params: { workspaceId: B.id },
    body: { email: newUser("b-invitee").email, role: "interviewer" },
  });
  bInvitationId = inv.body.invitation.id;

  // B's role with requirements and a draft rubric version (drafts are the editable case, so an
  // attack that got through would show up as a change).
  const asB = { as: B.members.owner, method: "POST" };
  const created = await call(roles.POST, {
    ...asB,
    params: { workspaceId: B.id },
    body: { title: "B's role", status: "open" },
  });
  bRoleId = created.body.role.id;
  const roleParams = { workspaceId: B.id, roleId: bRoleId };
  await call(requirements.PUT, {
    ...asB,
    method: "PUT",
    params: roleParams,
    body: { requirements: [{ text: "B requirement", priority: "must" }] },
  });
  const v = await call(rubricVersions.POST, { ...asB, params: roleParams });
  bVersionId = v.body.rubric.latest.id;
  await call(rubricVersion.PUT, {
    ...asB,
    method: "PUT",
    params: { ...roleParams, versionId: bVersionId },
    body: { competencies: [competency("B competency")] },
  });

  // B's candidate with an application on B's role.
  const cand = await call(candidates.POST, {
    ...asB,
    params: { workspaceId: B.id },
    body: { fullName: "B Candidate", roleId: bRoleId },
  });
  bCandidateId = cand.body.candidate.id;
  bApplicationId = cand.body.candidate.applications[0].id;
  const bStages = await call(stages.GET, { as: B.members.owner, params: { workspaceId: B.id } });
  bStageId = bStages.body.stages.find((s: { key: string }) => s.key === "screening").id;

  // A document row for B's candidate (no file needed: every attack must stop before storage).
  bDocumentId = await withWorkspace(
    app.db,
    { workspaceId: B.id, userId: B.members.owner.userId },
    async (s) =>
      (
        await insertDocument(s, {
          candidateId: bCandidateId,
          storageKey: buildKey(B.id, "candidates", bCandidateId, "documents", "fixture"),
          mime: CV_MIME.pdf,
          sizeBytes: 10,
          sha256: "0".repeat(64),
          originalName: "cv.pdf",
          uploadedBy: B.members.owner.userId,
        })
      ).id,
  );
});

afterAll(async () => {
  await app.close();
});

const bIds = (): Ids => ({
  workspaceId: B.id,
  membershipId: B.members.recruiter.membershipId,
  invitationId: bInvitationId,
  roleId: bRoleId,
  versionId: bVersionId,
  candidateId: bCandidateId,
  applicationId: bApplicationId,
  stageId: bStageId,
  documentId: bDocumentId,
});

describe("tenant isolation", () => {
  it("covers every workspace-scoped route and method", async () => {
    const root = fileURLToPath(new URL("../src/app/api/v1", import.meta.url));
    const found: string[] = [];
    async function walk(dir: string) {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.name === "route.ts") {
          const src = await readFile(p, "utf8");
          if (!/permission:/.test(src)) continue; // authenticated-only routes have no workspace
          for (const m of src.matchAll(/export const (GET|POST|PATCH|PUT|DELETE)\b/g)) {
            found.push(`${m[1]} ${relative(root, p).replaceAll("\\", "/")}`);
          }
        }
      }
    }
    await walk(root);
    const tested = endpoints.map((e) => `${e.method} ${e.route}`);
    expect(found.sort()).toEqual([...new Set(tested)].sort());
  });

  for (const ep of endpoints) {
    describe(`${ep.method} ${ep.route}`, () => {
      it("member of A using B's IDs → 404, B unchanged", async () => {
        const before = await snapshotB();
        const res = await run(ep, A.members.owner, bIds());
        expect(res.status).toBe(404);
        expect(await snapshotB()).toEqual(before);
      });

      if (ep.hasResource) {
        it("member of A using A's workspace with B's resource ID → 404, B unchanged", async () => {
          const before = await snapshotB();
          const res = await run(ep, A.members.owner, { ...bIds(), workspaceId: A.id });
          expect(res.status).toBe(404);
          expect(await snapshotB()).toEqual(before);
        });
      }

      it("non-member → 404, B unchanged", async () => {
        const before = await snapshotB();
        const res = await run(ep, newUser("stranger"), bIds());
        expect(res.status).toBe(404);
        expect(await snapshotB()).toEqual(before);
      });

      if (!can("interviewer", ep.permission)) {
        it("member of B without permission → 403, B unchanged", async () => {
          const before = await snapshotB();
          const res = await run(ep, B.members.interviewer, bIds());
          expect(res.status).toBe(403);
          expect(await snapshotB()).toEqual(before);
        });
      }
    });
  }
});
