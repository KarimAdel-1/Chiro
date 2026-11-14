import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import fc from "fast-check";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_STAGES } from "@ii/shared";
import { afterAll, beforeAll, describe, expect, it, inject } from "vitest";
import { createDatabase, type Database } from "./client";
import { withWorkspace, type Scope } from "./context";
import { upsertUser } from "./repositories/lookups";
import { insertMembership } from "./repositories/memberships";
import { insertWorkspace } from "./repositories/workspaces";
import { firstActiveStage, insertDefaultStages, listStages } from "./repositories/pipeline";
import {
  insertRole,
  listRoles,
  replaceRequirements,
  roleCounts,
  roleIdsForHiringManager,
  setHiringManagers,
} from "./repositories/roles";
import {
  insertRubricVersion,
  isRubricLocked,
  latestCompetencyCounts,
  replaceCompetencies,
  updateRubricVersion,
} from "./repositories/rubrics";
import {
  applicationCountsByStage,
  deleteCandidate,
  getCandidate,
  getDocument,
  latestProfile,
  listApplicationsForCandidate,
  listDocuments,
  listNotes,
  listStageChanges,
  updateDocument,
  insertApplication,
  insertCandidate,
  insertDocument,
  insertInitialStageChange,
  insertNote,
  insertProfile,
  listCandidateRows,
  moveApplicationStage,
} from "./repositories/candidates";
import {
  applicationNotes,
  applications,
  candidateDocuments,
  candidateProfiles,
  candidates,
  jobRequirements,
  jobRoleHiringManagers,
  jobRoles,
  pipelineStages,
  rubricCompetencies,
  rubricVersions,
  stageChanges,
} from "./schema";

/** Spec 04 tasks 2.4–2.5: RLS, composite FKs, rubric locking, cascades, isolation property. */

const urls = inject("db");
let app: ReturnType<typeof createDatabase>;
let db: Database;

const NEW_TABLES = [
  pipelineStages,
  jobRoles,
  jobRoleHiringManagers,
  jobRequirements,
  rubricVersions,
  rubricCompetencies,
  candidates,
  candidateDocuments,
  candidateProfiles,
  applications,
  stageChanges,
  applicationNotes,
] as const;

const anchors = { below: "b", partially_meets: "p", meets: "m", exceeds: "e" };

type Ws = {
  workspaceId: string;
  ownerId: string;
  managerId: string;
  roleId: string;
  candidateId: string;
  applicationId: string;
  versionId: string;
};

async function makeUser(tag: string): Promise<string> {
  return upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
}

async function inWs<T>(ws: { workspaceId: string; ownerId: string }, fn: (s: Scope) => Promise<T>) {
  return withWorkspace(db, { workspaceId: ws.workspaceId, userId: ws.ownerId }, fn);
}

/** A workspace with stages, a role (+ requirement, rubric, hiring manager) and one application. */
async function makeWorkspace(tag: string): Promise<Ws> {
  const ownerId = await makeUser(`${tag}-owner`);
  const managerId = await makeUser(`${tag}-hm`);
  const workspaceId = randomUUID();
  return withWorkspace(db, { workspaceId, userId: ownerId }, async (s) => {
    await insertWorkspace(s, { name: `WS ${tag}`, slug: `ws-${tag}` });
    await insertMembership(s, { userId: ownerId, role: "owner" });
    await insertMembership(s, { userId: managerId, role: "hiring_manager" });
    await insertDefaultStages(s);
    const role = await insertRole(s, { title: `Role ${tag}`, createdBy: ownerId });
    await replaceRequirements(s, role.id, [{ text: "TypeScript", priority: "must" }]);
    await setHiringManagers(s, role.id, [managerId]);
    const version = await insertRubricVersion(s, {
      roleId: role.id,
      createdBy: ownerId,
      origin: "manual",
    });
    await replaceCompetencies(s, version.id, [
      { name: "Design", description: "", indicators: [], anchors, defaultWeight: 2 },
    ]);
    const cand = await insertCandidate(s, {
      fullName: `Cand ${tag}`,
      email: `${tag}@cand.dev`,
      createdBy: ownerId,
    });
    const stage = await firstActiveStage(s);
    const appl = await insertApplication(s, {
      candidateId: cand.id,
      roleId: role.id,
      stageId: stage!.id,
      createdBy: ownerId,
    });
    await insertInitialStageChange(s, {
      applicationId: appl.id,
      toStageId: stage!.id,
      by: ownerId,
    });
    await insertNote(s, { applicationId: appl.id, authorId: ownerId, body: "Strong CV" });
    const doc = await insertDocument(s, {
      candidateId: cand.id,
      storageKey: `workspaces/${workspaceId}/candidates/${cand.id}/documents/x`,
      mime: "application/pdf",
      sizeBytes: 10,
      sha256: "0".repeat(64),
      originalName: "cv.pdf",
      uploadedBy: ownerId,
    });
    await insertProfile(s, {
      candidateId: cand.id,
      documentId: doc.id,
      origin: "seed",
      data: { skills: [] },
    });
    return {
      workspaceId,
      ownerId,
      managerId,
      roleId: role.id,
      candidateId: cand.id,
      applicationId: appl.id,
      versionId: version.id,
    };
  });
}

/** Drizzle wraps driver errors; assert on the PostgreSQL error itself. */
async function failure(promise: Promise<unknown>): Promise<{ code?: string; message: string }> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected the statement to fail").not.toBeNull();
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  return { code: cause?.code, message: cause?.message ?? String(err) };
}

let A: Ws;
let B: Ws;

beforeAll(async () => {
  app = createDatabase(urls.appUrl, { max: 3 });
  db = app.db;
  A = await makeWorkspace(`pa${Date.now()}`);
  B = await makeWorkspace(`pb${Date.now()}`);
});

afterAll(async () => {
  await app?.close();
});

describe("row-level security on the Phase 1 tables", () => {
  it("returns no rows without a workspace context", async () => {
    for (const table of NEW_TABLES) {
      expect(await db.select().from(table), "a table leaked rows").toHaveLength(0);
    }
  });

  it("returns only the current workspace's rows", async () => {
    await inWs(A, async (s) => {
      for (const table of NEW_TABLES) {
        const rows = (await s.tx.select().from(table)) as { workspaceId: string }[];
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((r) => r.workspaceId === A.workspaceId)).toBe(true);
      }
    });
  });

  it("can't read or change another workspace's rows by ID", async () => {
    await inWs(A, async (s) => {
      expect(await getCandidate(s, B.candidateId)).toBeNull();
      const upd = await s.tx
        .update(candidates)
        .set({ fullName: "hacked" })
        .where(eq(candidates.id, B.candidateId))
        .returning();
      expect(upd).toHaveLength(0);
      expect(await deleteCandidate(s, B.candidateId)).toBe(false);
    });
    await inWs(B, async (s) =>
      expect((await getCandidate(s, B.candidateId))?.fullName).toMatch(/^Cand/),
    );
  });

  it("rejects inserting a row for another workspace", async () => {
    const f = await failure(
      inWs(A, (s) =>
        s.tx
          .insert(candidates)
          .values({ workspaceId: B.workspaceId, fullName: "x", createdBy: A.ownerId }),
      ),
    );
    expect(f.message).toMatch(/row-level security/);
  });

  it("rejects references into another workspace (composite foreign keys)", async () => {
    // A's transaction, A's workspace_id, but B's candidate: the (workspace_id, id) pair doesn't exist.
    const f = await failure(
      inWs(A, async (s) => {
        const stage = await firstActiveStage(s);
        await insertApplication(s, {
          candidateId: B.candidateId,
          roleId: A.roleId,
          stageId: stage!.id,
          createdBy: A.ownerId,
        });
      }),
    );
    expect(f.code).toBe("23503");
  });

  it("only lets workspace members be hiring managers", async () => {
    const f = await failure(inWs(A, (s) => setHiringManagers(s, A.roleId, [B.ownerId])));
    expect(f.code).toBe("23503");
  });

  it("keeps stage history and profiles append-only for the app role", async () => {
    for (const stmt of [
      sql`UPDATE stage_changes SET note = 'x'`,
      sql`DELETE FROM stage_changes`,
      sql`UPDATE candidate_profiles SET version = 99`,
      sql`DELETE FROM application_notes`,
    ]) {
      const f = await failure(inWs(A, (s) => s.tx.execute(stmt)));
      expect(f.code).toBe("42501"); // insufficient_privilege
    }
  });
});

describe("pipeline stages", () => {
  it("gives a workspace the default stages in order", async () => {
    const stages = await inWs(A, (s) => listStages(s));
    expect(stages.map((st) => [st.key, st.label, st.kind])).toEqual(
      DEFAULT_STAGES.map((d) => [d.key, d.label, d.kind]),
    );
  });

  it("migration 0006 backfills the same default stages as the code", async () => {
    const sqlText = await readFile(
      new URL("../drizzle/0006_roles_candidates_rls_and_locks.sql", import.meta.url),
      "utf8",
    );
    const rows = [
      ...sqlText.matchAll(/\('([a-z_]+)', '([^']+)', (\d+), '(active|hired|closed)'\)/g),
    ].map((m) => [m[1], m[2], m[4]]);
    expect(rows).toEqual(DEFAULT_STAGES.map((d) => [d.key, d.label, d.kind]));
  });

  it("won't remove a stage that applications are in", async () => {
    const f = await failure(
      inWs(A, async (s) => {
        const stage = await firstActiveStage(s);
        await s.tx.delete(pipelineStages).where(eq(pipelineStages.id, stage!.id));
      }),
    );
    expect(f.code).toMatch(/^(23503|42501)$/); // FK restrict, or no DELETE grant at all
  });

  it("moves an application and records the change in one transaction", async () => {
    await inWs(A, async (s) => {
      const stages = await listStages(s);
      const change = await moveApplicationStage(s, {
        applicationId: A.applicationId,
        fromStageId: stages[0]!.id,
        toStageId: stages[1]!.id,
        by: A.ownerId,
        note: "Good screen",
      });
      expect(change.note).toBe("Good screen");
      const [appl] = await s.tx
        .select()
        .from(applications)
        .where(eq(applications.id, A.applicationId));
      expect(appl?.stageId).toBe(stages[1]!.id);
      const counts = await roleCounts(s, [A.roleId]);
      expect(counts.get(A.roleId)).toEqual({
        roleId: A.roleId,
        applicants: 1,
        interviewing: 1,
        hired: 0,
      });
    });
  });

  it("rejects a duplicate application for the same candidate and role", async () => {
    const f = await failure(
      inWs(A, async (s) => {
        const stage = await firstActiveStage(s);
        await insertApplication(s, {
          candidateId: A.candidateId,
          roleId: A.roleId,
          stageId: stage!.id,
          createdBy: A.ownerId,
        });
      }),
    );
    expect(f.code).toBe("23505");
  });
});

describe("rubric locking (Req 4.3)", () => {
  it("allows edits to a draft, then refuses every change once locked", async () => {
    await inWs(A, (s) =>
      replaceCompetencies(s, A.versionId, [
        { name: "Design", description: "d", indicators: [], anchors, defaultWeight: 3 },
      ]),
    );
    await inWs(A, (s) => updateRubricVersion(s, A.versionId, { lockedAt: new Date() }));

    const attempts: Record<string, (s: Scope) => Promise<unknown>> = {
      publish: (s) => updateRubricVersion(s, A.versionId, { status: "published" }),
      replaceCompetencies: (s) => replaceCompetencies(s, A.versionId, []),
      editCompetency: (s) =>
        s.tx
          .update(rubricCompetencies)
          .set({ name: "x" })
          .where(eq(rubricCompetencies.rubricVersionId, A.versionId)),
      addCompetency: (s) =>
        s.tx.insert(rubricCompetencies).values({
          workspaceId: A.workspaceId,
          rubricVersionId: A.versionId,
          position: 9,
          name: "Extra",
          anchors,
        }),
    };
    const outcomes: Record<string, string> = {};
    for (const [name, attempt] of Object.entries(attempts)) {
      const err = await inWs(A, attempt).then(
        () => null,
        (e: unknown) => e,
      );
      outcomes[name] = err === null ? "changed" : isRubricLocked(err) ? "locked" : "other error";
    }
    expect(outcomes).toEqual({
      publish: "locked",
      replaceCompetencies: "locked",
      editCompetency: "locked",
      addCompetency: "locked",
    });
    // Deleting a version isn't granted to the app role at all.
    const f = await failure(
      inWs(A, (s) => s.tx.delete(rubricVersions).where(eq(rubricVersions.id, A.versionId))),
    );
    expect(f.code).toBe("42501");
  });

  it("still lets a new version be created after a lock", async () => {
    const v2 = await inWs(A, (s) =>
      insertRubricVersion(s, { roleId: A.roleId, createdBy: A.ownerId, origin: "copy" }),
    );
    expect(v2.version).toBe(2);
  });

  it("doesn't block deleting a whole workspace with locked rubrics", async () => {
    const C = await makeWorkspace(`pc${Date.now()}`);
    await inWs(C, (s) => updateRubricVersion(s, C.versionId, { lockedAt: new Date() }));
    await inWs(C, (s) => s.tx.execute(sql`DELETE FROM workspaces WHERE id = ${C.workspaceId}`));
    expect(await inWs(C, (s) => s.tx.select().from(rubricVersions))).toHaveLength(0);
  });
});

describe("deleting a candidate (Req 6.4)", () => {
  it("removes their applications, history, notes, documents and profiles", async () => {
    const D = await makeWorkspace(`pd${Date.now()}`);
    expect(await inWs(D, (s) => deleteCandidate(s, D.candidateId))).toBe(true);
    await inWs(D, async (s) => {
      for (const table of [
        applications,
        stageChanges,
        applicationNotes,
        candidateDocuments,
        candidateProfiles,
      ]) {
        expect(await s.tx.select().from(table)).toHaveLength(0);
      }
      expect(await listRoles(s)).toHaveLength(1); // the role stays
    });
  });
});

describe("hiring-manager visibility (spec 04 D3)", () => {
  it("lists only assigned roles and their candidates", async () => {
    await inWs(A, async (s) => {
      const other = await insertRole(s, { title: "Unassigned role", createdBy: A.ownerId });
      const visible = await roleIdsForHiringManager(s, A.managerId);
      expect(visible).toEqual([A.roleId]);
      expect((await listRoles(s, { visibleIds: visible })).map((r) => r.id)).toEqual([A.roleId]);
      expect((await listRoles(s)).map((r) => r.id)).toContain(other.id);

      const loner = await insertCandidate(s, { fullName: "No application", createdBy: A.ownerId });
      const forManager = await listCandidateRows(s, { visibleIds: visible, limit: 50, offset: 0 });
      expect(forManager.rows.map((r) => r.candidateId)).not.toContain(loner.id);
      expect(await getCandidate(s, loner.id, visible)).toBeNull();
      const forRecruiter = await listCandidateRows(s, { visibleIds: null, limit: 50, offset: 0 });
      expect(forRecruiter.rows.map((r) => r.candidateId)).toContain(loner.id);
    });
  });
});

describe("repositories", () => {
  it("keeps requirement IDs when the list is reordered or edited (Req 3.3)", async () => {
    await inWs(B, async (s) => {
      const first = await replaceRequirements(s, B.roleId, [
        { text: "TypeScript", priority: "must" },
        { text: "GraphQL", priority: "nice" },
      ]);
      const [ts, gql] = first;
      const second = await replaceRequirements(s, B.roleId, [
        { id: gql!.id, text: "GraphQL APIs", priority: "must" },
        { id: ts!.id, text: "TypeScript", priority: "must" },
        { id: randomUUID(), text: "Kubernetes", priority: "nice" }, // unknown ID → new item
      ]);
      expect(second.map((r) => [r.text, r.position])).toEqual([
        ["GraphQL APIs", 0],
        ["TypeScript", 1],
        ["Kubernetes", 2],
      ]);
      expect(second[0]!.id).toBe(gql!.id);
      expect(second[1]!.id).toBe(ts!.id);
      const third = await replaceRequirements(s, B.roleId, [
        { id: ts!.id, text: "TypeScript", priority: "must" },
      ]);
      expect(third.map((r) => r.id)).toEqual([ts!.id]);
    });
  });

  it("counts competencies of the latest rubric version, applications per stage, and a candidate's applications", async () => {
    await inWs(B, async (s) => {
      const v2 = await insertRubricVersion(s, {
        roleId: B.roleId,
        createdBy: B.ownerId,
        origin: "copy",
      });
      await replaceCompetencies(s, v2.id, [
        { name: "A", description: "", indicators: [], anchors, defaultWeight: 1 },
        { name: "B", description: "", indicators: [], anchors, defaultWeight: 1 },
        { name: "C", description: "", indicators: [], anchors, defaultWeight: 1 },
      ]);
      expect((await latestCompetencyCounts(s, [B.roleId])).get(B.roleId)).toBe(3);
      expect(Object.fromEntries(await applicationCountsByStage(s, null))).toEqual({ applied: 1 });
      expect(Object.fromEntries(await applicationCountsByStage(s, []))).toEqual({});
      const apps = await listApplicationsForCandidate(s, B.candidateId, null);
      expect(apps.map((a) => [a.roleId, a.stageKey])).toEqual([[B.roleId, "applied"]]);
      expect(await listApplicationsForCandidate(s, B.candidateId, [])).toEqual([]);
      expect((await listStageChanges(s, [B.applicationId])).map((c) => c.fromStageId)).toEqual([
        null,
      ]);
      expect((await listNotes(s, [B.applicationId])).map((n) => n.body)).toEqual(["Strong CV"]);
    });
  });

  it("stores profile versions and document status changes", async () => {
    await inWs(B, async (s) => {
      const [doc] = await listDocuments(s, B.candidateId);
      expect(doc).not.toHaveProperty("extractedText");
      expect(doc).not.toHaveProperty("storageKey");
      await updateDocument(s, doc!.id, { status: "extracted", extractedText: "Jane Doe\nReact" });
      expect((await getDocument(s, doc!.id))?.extractedText).toBe("Jane Doe\nReact");
      const p2 = await insertProfile(s, {
        candidateId: B.candidateId,
        documentId: doc!.id,
        origin: "reviewed",
        data: { skills: [] },
        reviewedBy: B.ownerId,
        reviewedAt: new Date(),
      });
      expect(p2.version).toBe(2);
      expect((await latestProfile(s, B.candidateId))?.id).toBe(p2.id);
    });
  });
});

describe("profile versions under concurrency", () => {
  it("numbers concurrent profile writes for one candidate without a unique violation", async () => {
    const pool = createDatabase(urls.appUrl, { max: 6 });
    try {
      const writes = await Promise.all(
        Array.from({ length: 6 }, () =>
          withWorkspace(pool.db, { workspaceId: B.workspaceId, userId: B.ownerId }, (s) =>
            insertProfile(s, {
              candidateId: B.candidateId,
              documentId: null,
              origin: "reviewed",
              data: { skills: [] },
            }),
          ),
        ),
      );
      const versions = writes.map((w) => w.version).sort((a, b) => a - b);
      expect(new Set(versions).size).toBe(6);
      expect(versions.at(-1)! - versions[0]!).toBe(5);
    } finally {
      await pool.close();
    }
  });
});

describe("tenant isolation (property-based, Req 14.3)", () => {
  it("each workspace lists exactly its own roles and candidates", async () => {
    let run = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            roles: fc.integer({ min: 0, max: 3 }),
            cands: fc.integer({ min: 0, max: 4 }),
          }),
          {
            minLength: 2,
            maxLength: 3,
          },
        ),
        fc.string({ maxLength: 6 }),
        async (shapes, search) => {
          run++;
          const created = [];
          for (const [i, shape] of shapes.entries()) {
            const ownerId = await makeUser(`prop${Date.now()}-${run}-${i}`);
            const workspaceId = randomUUID();
            const ids = await withWorkspace(db, { workspaceId, userId: ownerId }, async (s) => {
              await insertWorkspace(s, { name: "P", slug: `p-${workspaceId}` });
              await insertMembership(s, { userId: ownerId, role: "owner" });
              await insertDefaultStages(s);
              const stage = await firstActiveStage(s);
              const roleIds: string[] = [];
              for (let r = 0; r < shape.roles; r++) {
                roleIds.push((await insertRole(s, { title: `R${r}`, createdBy: ownerId })).id);
              }
              const candidateIds: string[] = [];
              for (let c = 0; c < shape.cands; c++) {
                const cand = await insertCandidate(s, { fullName: `C${c}`, createdBy: ownerId });
                candidateIds.push(cand.id);
                if (roleIds[c % Math.max(roleIds.length, 1)]) {
                  await insertApplication(s, {
                    candidateId: cand.id,
                    roleId: roleIds[c % roleIds.length]!,
                    stageId: stage!.id,
                    createdBy: ownerId,
                  });
                }
              }
              return { roleIds, candidateIds };
            });
            created.push({ workspaceId, ownerId, ...ids });
          }
          for (const ws of created) {
            await inWs(ws, async (s) => {
              const roles = await listRoles(s, { q: search || undefined });
              const rows = await listCandidateRows(s, {
                visibleIds: null,
                q: search || undefined,
                limit: 500,
                offset: 0,
              });
              expect(roles.every((r) => r.workspaceId === ws.workspaceId)).toBe(true);
              expect(roles.every((r) => ws.roleIds.includes(r.id))).toBe(true);
              expect(rows.rows.every((r) => ws.candidateIds.includes(r.candidateId))).toBe(true);
              if (!search) {
                expect(new Set(rows.rows.map((r) => r.candidateId)).size).toBe(
                  ws.candidateIds.length,
                );
                expect(roles).toHaveLength(ws.roleIds.length);
              }
            });
          }
        },
      ),
      { numRuns: 12 },
    );
  });
});
