import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import fc from "fast-check";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_ROUND_TYPES, isDomainError } from "@ii/shared";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase, type Database } from "./client";
import { withWorkspace } from "./context";
import { runMigrations } from "./migrate";
import { deleteCandidate } from "./repositories/candidates";
import {
  addParticipants,
  cancelInterview,
  deleteInterview,
  insertInterview,
  isInterviewCancelled,
  isInterviewStarted,
  listInterviews,
  updateInterview,
} from "./repositories/interviews";
import { addPlanItems, insertPlan } from "./repositories/plans";
import { listRoundTypes } from "./repositories/round-types";
import { insertMembership } from "./repositories/memberships";
import { insertWorkspace } from "./repositories/workspaces";
import { insertRubricVersion, isRubricLocked, replaceCompetencies } from "./repositories/rubrics";
import {
  anchors,
  inWs as inWsDb,
  makeInterviewWorkspace,
  makeUser,
  planItem,
  type InterviewWs,
} from "./testing/interview-fixtures";
import {
  applications,
  candidateProfiles,
  candidates,
  interviewParticipants,
  interviewPlanItems,
  interviewPlans,
  interviewRoundTypes,
  interviews,
  rubricVersions,
  stageChanges,
  type Interview,
} from "./schema";
import type { Scope } from "./context";

/** Spec 05 task 2.4–2.5: RLS, composite FKs, triggers, grants, migration, cascades, property. */

const urls = inject("db");
let app: ReturnType<typeof createDatabase>;
let db: Database;

const NEW_TABLES = [
  interviewRoundTypes,
  interviews,
  interviewParticipants,
  interviewPlans,
  interviewPlanItems,
] as const;

const inWs = <T>(ws: { workspaceId: string; ownerId: string }, fn: (s: Scope) => Promise<T>) =>
  inWsDb(db, ws, fn);

async function failure(promise: Promise<unknown>): Promise<{ code?: string; message: string }> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected the statement to fail").not.toBeNull();
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  return {
    code: cause?.code ?? (err as { code?: string }).code,
    message: cause?.message ?? String(err),
  };
}

async function schedule(
  ws: InterviewWs,
  opts: { interviewerIds?: string[]; at?: Date; applicationId?: string } = {},
): Promise<Interview> {
  return inWs(ws, (s) =>
    insertInterview(s, {
      applicationId: opts.applicationId ?? ws.applicationId,
      rubricVersionId: ws.versionId,
      roundType: "technical",
      scheduledAt: opts.at ?? new Date("2026-11-20T09:00:00Z"),
      plannedDurationMin: 60,
      createdBy: ws.ownerId,
      interviewerIds: opts.interviewerIds ?? [ws.interviewerId],
    }),
  );
}

/** Raw status change, as spec 06 will make it (this spec's code never writes these values). */
async function setStatus(ws: InterviewWs, id: string, status: Interview["status"]) {
  await inWs(ws, (s) => s.tx.update(interviews).set({ status }).where(eq(interviews.id, id)));
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (e: unknown) => e,
  );
}

let A: InterviewWs;
let B: InterviewWs;
let aInterview: Interview;

beforeAll(async () => {
  app = createDatabase(urls.appUrl, { max: 3 });
  db = app.db;
  A = await makeInterviewWorkspace(db, `ia${Date.now()}`);
  B = await makeInterviewWorkspace(db, `ib${Date.now()}`);
  aInterview = await schedule(A);
  const bInterview = await schedule(B);
  for (const [ws, interview] of [
    [A, aInterview],
    [B, bInterview],
  ] as const) {
    await inWs(ws, async (s) => {
      const plan = await insertPlan(s, {
        interviewId: interview.id,
        applicationId: ws.applicationId,
      });
      await s.tx
        .update(interviewPlans)
        .set({ profileId: ws.profileId })
        .where(eq(interviewPlans.id, plan.id));
      await addPlanItems(s, plan.id, [planItem(ws, "How do you type a reducer?")]);
    });
  }
});

afterAll(async () => {
  await app?.close();
});

describe("row-level security on the spec 05 tables", () => {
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

  it("can't change or delete another workspace's rows", async () => {
    await inWs(B, async (s) => {
      const upd = await s.tx
        .update(interviews)
        .set({ note: "hacked" })
        .where(eq(interviews.id, aInterview.id))
        .returning();
      expect(upd).toHaveLength(0);
      expect(await deleteInterview(s, aInterview.id)).toBe(false);
      const items = await s.tx
        .update(interviewPlanItems)
        .set({ question: "hacked" })
        .where(eq(interviewPlanItems.workspaceId, A.workspaceId))
        .returning();
      expect(items).toHaveLength(0);
    });
    const [row] = await inWs(A, (s) =>
      s.tx.select().from(interviews).where(eq(interviews.id, aInterview.id)),
    );
    expect(row?.note).toBeNull();
  });

  it("rejects inserting a row for another workspace", async () => {
    for (const insert of [
      (s: Scope) =>
        s.tx.insert(interviewRoundTypes).values({
          workspaceId: B.workspaceId,
          key: "x_round",
          label: "X",
          defaultDurationMin: 30,
          position: 9,
        }),
      (s: Scope) =>
        s.tx.insert(interviewPlans).values({
          workspaceId: B.workspaceId,
          interviewId: null,
          applicationId: B.applicationId,
        }),
    ]) {
      const f = await failure(inWs(A, insert));
      expect(f.message).toMatch(/row-level security/);
    }
  });

  it("keeps workspace isolation as the only policy on each table (D3)", async () => {
    const mig = createDatabase(urls.migrationUrl, { max: 1 });
    const res = await mig.db.execute<{ table: string; rls: boolean; policies: string[] }>(sql`
      SELECT c.relname AS table, c.relrowsecurity AS rls,
             ARRAY(SELECT p.polname::text FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('interview_round_types', 'interviews',
        'interview_participants', 'interview_plans', 'interview_plan_items')
      ORDER BY c.relname`);
    await mig.close();
    expect(res.rows).toHaveLength(5);
    for (const r of res.rows) {
      expect(r.rls).toBe(true);
      expect(r.policies).toEqual([`${r.table}_isolation`]);
    }
  });

  it("grants the app role only what it needs (plans and items go by cascade)", async () => {
    for (const stmt of [
      sql`DELETE FROM interview_plans`,
      sql`DELETE FROM interview_plan_items`,
      sql`DELETE FROM interview_round_types`,
      sql`UPDATE interview_participants SET user_id = user_id`,
    ]) {
      const f = await failure(inWs(A, (s) => s.tx.execute(stmt)));
      expect(f.code).toBe("42501");
    }
  });
});

describe("composite foreign keys (Req 12.1)", () => {
  it("rejects another workspace's application, rubric version and round type", async () => {
    const base = {
      workspaceId: A.workspaceId,
      applicationId: A.applicationId,
      rubricVersionId: A.versionId,
      roundType: "technical",
      scheduledAt: new Date(),
      plannedDurationMin: 30,
      createdBy: A.ownerId,
    };
    await inWs(B, (s) =>
      s.tx.insert(interviewRoundTypes).values({
        workspaceId: B.workspaceId,
        key: "b_only",
        label: "B only",
        defaultDurationMin: 30,
        position: 9,
      }),
    );
    for (const bad of [
      { applicationId: B.applicationId },
      { rubricVersionId: B.versionId },
      { roundType: "b_only" },
    ]) {
      const f = await failure(inWs(A, (s) => s.tx.insert(interviews).values({ ...base, ...bad })));
      expect(f.code, JSON.stringify(bad)).toBe("23503");
    }
  });

  it("rejects another workspace's profile on a plan", async () => {
    const f = await failure(
      inWs(A, (s) =>
        s.tx
          .update(interviewPlans)
          .set({ profileId: B.profileId })
          .where(eq(interviewPlans.interviewId, aInterview.id)),
      ),
    );
    expect(f.code).toBe("23503");
  });

  it("rejects a member of another workspace as interviewer, and a double assignment", async () => {
    const foreign = await failure(inWs(A, (s) => addParticipants(s, aInterview.id, [B.ownerId])));
    expect(foreign.code).toBe("23503");
    const twice = await failure(
      inWs(A, (s) => addParticipants(s, aInterview.id, [A.interviewerId])),
    );
    expect(twice.code).toBe("23505");
  });

  it("keeps one plan per interview and one analysis per application", async () => {
    const f = await failure(
      inWs(A, (s) => insertPlan(s, { interviewId: aInterview.id, applicationId: A.applicationId })),
    );
    expect(f.code).toBe("23505");
    await inWs(A, (s) => insertPlan(s, { interviewId: null, applicationId: A.otherApplicationId }));
    const g = await failure(
      inWs(A, (s) => insertPlan(s, { interviewId: null, applicationId: A.otherApplicationId })),
    );
    expect(g.code).toBe("23505");
  });

  it("clears only the profile link when a profile goes (on delete set null (profile_id))", async () => {
    const C = await makeInterviewWorkspace(db, `ic${Date.now()}`);
    const interview = await schedule(C);
    const planId = await inWs(C, async (s) => {
      const plan = await insertPlan(s, {
        interviewId: interview.id,
        applicationId: C.applicationId,
      });
      await s.tx
        .update(interviewPlans)
        .set({ profileId: C.profileId })
        .where(eq(interviewPlans.id, plan.id));
      return plan.id;
    });
    // Profiles are append-only for the app role; the schema owner deletes one directly.
    const mig = createDatabase(urls.migrationUrl, { max: 1 });
    await mig.db.delete(candidateProfiles).where(eq(candidateProfiles.id, C.profileId));
    await mig.close();
    const [plan] = await inWs(C, (s) =>
      s.tx.select().from(interviewPlans).where(eq(interviewPlans.id, planId)),
    );
    expect(plan?.profileId).toBeNull();
    expect(plan?.workspaceId).toBe(C.workspaceId);
  });
});

describe("rubric lock on create (Req 2.2)", () => {
  it("locks the interview's rubric version in the same transaction", async () => {
    const D = await makeInterviewWorkspace(db, `id${Date.now()}`);
    const lockedInTx = await inWs(D, async (s) => {
      await insertInterview(s, {
        applicationId: D.applicationId,
        rubricVersionId: D.versionId,
        roundType: "screening",
        scheduledAt: new Date(),
        plannedDurationMin: 30,
        createdBy: D.ownerId,
        interviewerIds: [D.interviewerId],
      });
      const [v] = await s.tx
        .select()
        .from(rubricVersions)
        .where(eq(rubricVersions.id, D.versionId));
      return v?.lockedAt;
    });
    expect(lockedInTx).toBeInstanceOf(Date);
    const err = await caught(
      inWs(D, (s) =>
        replaceCompetencies(s, D.versionId, [
          { name: "Other", description: "", indicators: [], anchors, defaultWeight: 1 },
        ]),
      ),
    );
    expect(isRubricLocked(err)).toBe(true);
  });

  it("doesn't lock anything when the insert rolls back", async () => {
    const E = await makeInterviewWorkspace(db, `ie${Date.now()}`);
    await caught(
      inWs(E, async (s) => {
        await insertInterview(s, {
          applicationId: E.applicationId,
          rubricVersionId: E.versionId,
          roundType: "screening",
          scheduledAt: new Date(),
          plannedDurationMin: 30,
          createdBy: E.ownerId,
          interviewerIds: [E.interviewerId],
        });
        throw new Error("roll back");
      }),
    );
    const [v] = await inWs(E, (s) =>
      s.tx.select().from(rubricVersions).where(eq(rubricVersions.id, E.versionId)),
    );
    expect(v?.lockedAt).toBeNull();
    expect(await inWs(E, (s) => s.tx.select().from(interviews))).toHaveLength(0);
  });
});

describe("interviews_guard (Req 2.3, 2.4, D10)", () => {
  it("rejects an insert whose status isn't scheduled (KV002)", async () => {
    const err = await caught(
      inWs(A, (s) =>
        s.tx.insert(interviews).values({
          workspaceId: A.workspaceId,
          applicationId: A.applicationId,
          rubricVersionId: A.versionId,
          roundType: "technical",
          scheduledAt: new Date(),
          plannedDurationMin: 30,
          createdBy: A.ownerId,
          status: "completed",
        }),
      ),
    );
    expect(isInterviewStarted(err)).toBe(true);
  });

  it("allows a rubric version change while scheduled and without plan items", async () => {
    const i = await schedule(A, { applicationId: A.otherApplicationId });
    const v2 = await inWs(A, (s) =>
      insertRubricVersion(s, { roleId: A.roleId, createdBy: A.ownerId, origin: "copy" }),
    );
    await inWs(A, (s) =>
      s.tx.update(interviews).set({ rubricVersionId: v2.id }).where(eq(interviews.id, i.id)),
    );
  });

  it("rejects a rubric version change once a plan item exists (KV002)", async () => {
    const v3 = await inWs(A, (s) =>
      insertRubricVersion(s, { roleId: A.roleId, createdBy: A.ownerId, origin: "copy" }),
    );
    const err = await caught(
      inWs(A, (s) =>
        s.tx
          .update(interviews)
          .set({ rubricVersionId: v3.id })
          .where(eq(interviews.id, aInterview.id)),
      ),
    );
    expect(isInterviewStarted(err)).toBe(true);
  });

  it("rejects a rubric change, a cancel and a direct delete once started (KV002, KV003)", async () => {
    const i = await schedule(A);
    await setStatus(A, i.id, "in_progress");
    const v = await inWs(A, (s) =>
      insertRubricVersion(s, { roleId: A.roleId, createdBy: A.ownerId, origin: "copy" }),
    );
    expect(
      isInterviewStarted(
        await caught(
          inWs(A, (s) =>
            s.tx.update(interviews).set({ rubricVersionId: v.id }).where(eq(interviews.id, i.id)),
          ),
        ),
      ),
    ).toBe(true);
    const cancel = await caught(inWs(A, (s) => cancelInterview(s, i.id)));
    expect(isDomainError(cancel) && cancel.code).toBe("INTERVIEW_CANCELLED");
    const del = await caught(inWs(A, (s) => deleteInterview(s, i.id)));
    expect(isDomainError(del) && del.code).toBe("INTERVIEW_STARTED");
  });

  it("makes cancelled final: no change at all (KV003), but it can be deleted", async () => {
    const i = await schedule(A);
    const cancelled = await inWs(A, (s) => cancelInterview(s, i.id));
    expect(cancelled?.status).toBe("cancelled");
    const raw = await caught(
      inWs(A, (s) =>
        s.tx.update(interviews).set({ status: "scheduled" }).where(eq(interviews.id, i.id)),
      ),
    );
    expect(isInterviewCancelled(raw)).toBe(true);
    const reschedule = await caught(
      inWs(A, (s) => updateInterview(s, i.id, { scheduledAt: new Date() })),
    );
    expect(isDomainError(reschedule) && reschedule.code).toBe("INTERVIEW_CANCELLED");
    const again = await caught(inWs(A, (s) => cancelInterview(s, i.id)));
    expect(isDomainError(again) && again.code).toBe("INTERVIEW_CANCELLED");
    expect(await inWs(A, (s) => deleteInterview(s, i.id))).toBe(true);
  });

  it("leaves moves among spec 06's statuses to spec 06", async () => {
    const i = await schedule(A);
    await setStatus(A, i.id, "in_progress");
    await setStatus(A, i.id, "syncing");
    await setStatus(A, i.id, "completed");
  });
});

describe("migration 0012 (Req 12.6)", () => {
  const MIGRATION = new URL("../drizzle/0012_interview_prep.sql", import.meta.url);

  async function backfillSql(): Promise<string> {
    const text = await readFile(MIGRATION, "utf8");
    const start = text.indexOf("INSERT INTO public.interview_round_types");
    expect(start).toBeGreaterThan(0);
    return text.slice(start).split("--> statement-breakpoint")[0]!;
  }

  it("backfills the same default round types as the code", async () => {
    const text = await backfillSql();
    const rows = [...text.matchAll(/\('([a-z_]+)', '([^']+)', (\d+), (\d+)\)/g)].map((m) => [
      m[1],
      m[2],
      Number(m[3]),
      Number(m[4]),
    ]);
    expect(rows).toEqual(
      DEFAULT_ROUND_TYPES.map((r, i) => [r.key, r.label, r.defaultDurationMin, i]),
    );
    expect((await inWs(A, (s) => listRoundTypes(s))).map((r) => r.key)).toEqual(
      DEFAULT_ROUND_TYPES.map((r) => r.key),
    );
  });

  it("re-applies cleanly and leaves spec 04 data untouched", async () => {
    // A workspace created without round types stands in for one that existed before 0012.
    const ownerId = await makeUser(db, `old${Date.now()}`);
    const old = { workspaceId: randomUUID(), ownerId };
    await withWorkspace(db, { workspaceId: old.workspaceId, userId: ownerId }, async (s) => {
      await insertWorkspace(s, { name: "Old", slug: `old-${old.workspaceId}` });
      await insertMembership(s, { userId: ownerId, role: "owner" });
    });

    const mig = createDatabase(urls.migrationUrl, { max: 1 });
    const snapshot = async () => {
      const res = await mig.db.execute<{ name: string; n: number; digest: string }>(sql`
        SELECT 'candidates' AS name, count(*)::int AS n,
               coalesce(md5(string_agg(c::text, ',' ORDER BY c.id)), '') AS digest
          FROM ${candidates} c
        UNION ALL SELECT 'applications', count(*)::int,
               coalesce(md5(string_agg(a::text, ',' ORDER BY a.id)), '') FROM ${applications} a
        UNION ALL SELECT 'stage_changes', count(*)::int,
               coalesce(md5(string_agg(x::text, ',' ORDER BY x.id)), '') FROM ${stageChanges} x
        UNION ALL SELECT 'candidate_profiles', count(*)::int,
               coalesce(md5(string_agg(p::text, ',' ORDER BY p.id)), '') FROM ${candidateProfiles} p
        UNION ALL SELECT 'interviews', count(*)::int,
               coalesce(md5(string_agg(i::text, ',' ORDER BY i.id)), '') FROM ${interviews} i
        UNION ALL SELECT 'migrations', count(*)::int, '' FROM drizzle.__drizzle_migrations`);
      return res.rows;
    };
    try {
      const before = await snapshot();
      // The migrator records each applied file, so running it again is a no-op.
      await runMigrations(urls.migrationUrl);
      // The data part (backfill) is idempotent on its own: run it twice more.
      const backfill = await backfillSql();
      const first = await mig.db.execute(sql.raw(backfill));
      const second = await mig.db.execute(sql.raw(backfill));
      const after = await snapshot();
      expect(after).toEqual(before);
      // At least the "old" workspace's four (other test files also create bare workspaces).
      expect(first.rowCount).toBeGreaterThanOrEqual(DEFAULT_ROUND_TYPES.length);
      expect(second.rowCount).toBe(0);
    } finally {
      await mig.close();
    }
    const types = await inWs(old, (s) => listRoundTypes(s));
    expect(types.map((t) => [t.key, t.defaultDurationMin])).toEqual(
      DEFAULT_ROUND_TYPES.map((r) => [r.key, r.defaultDurationMin]),
    );
  });
});

describe("deletion cascades (Req 12.3, 12.7)", () => {
  it("deletes a candidate's interviews, participants, plans, analyses and items", async () => {
    const F = await makeInterviewWorkspace(db, `if${Date.now()}`);
    const i = await schedule(F, { interviewerIds: [F.interviewerId, F.interviewer2Id] });
    await inWs(F, async (s) => {
      const plan = await insertPlan(s, { interviewId: i.id, applicationId: F.applicationId });
      await addPlanItems(s, plan.id, [planItem(F, "Walk me through the migration.")]);
      await insertPlan(s, { interviewId: null, applicationId: F.otherApplicationId });
    });
    await setStatus(F, i.id, "in_progress"); // a started interview still goes with its candidate
    expect(await inWs(F, (s) => deleteCandidate(s, F.candidateId))).toBe(true);
    await inWs(F, async (s) => {
      for (const table of [interviews, interviewParticipants, interviewPlans, interviewPlanItems]) {
        expect(await s.tx.select().from(table)).toHaveLength(0);
      }
      expect(await listRoundTypes(s)).toHaveLength(DEFAULT_ROUND_TYPES.length);
    });
  });

  it("deletes a workspace with interviews, plans and a locked rubric", async () => {
    const G = await makeInterviewWorkspace(db, `ig${Date.now()}`);
    const i = await schedule(G);
    await inWs(G, async (s) => {
      const plan = await insertPlan(s, { interviewId: i.id, applicationId: G.applicationId });
      await s.tx
        .update(interviewPlans)
        .set({ profileId: G.profileId })
        .where(eq(interviewPlans.id, plan.id));
      await addPlanItems(s, plan.id, [planItem(G, "What would you change?")]);
      await insertPlan(s, { interviewId: null, applicationId: G.otherApplicationId });
    });
    await setStatus(G, i.id, "completed");
    const [v] = await inWs(G, (s) =>
      s.tx.select().from(rubricVersions).where(eq(rubricVersions.id, G.versionId)),
    );
    expect(v?.lockedAt).not.toBeNull();
    await inWs(G, (s) => s.tx.execute(sql`DELETE FROM workspaces WHERE id = ${G.workspaceId}`));
    const mig = createDatabase(urls.migrationUrl, { max: 1 });
    try {
      for (const table of [...NEW_TABLES, rubricVersions]) {
        const res = await mig.db.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM ${table} WHERE workspace_id = ${G.workspaceId}`,
        );
        expect(res.rows[0]?.n).toBe(0);
      }
    } finally {
      await mig.close();
    }
  });
});

describe("tenant isolation (property-based, Req 14.3)", () => {
  it("each workspace lists only its own interviews, plans and items", async () => {
    const pool: InterviewWs[] = [A, B, await makeInterviewWorkspace(db, `ip${Date.now()}`)];
    const created = new Map<string, Set<string>>(pool.map((ws) => [ws.workspaceId, new Set()]));
    for (const ws of pool) {
      const rows = await inWs(ws, (s) =>
        listInterviews(s, { kind: "all" }, { limit: 500, includeCancelled: true }),
      );
      for (const r of rows) created.get(ws.workspaceId)!.add(r.id);
    }
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            ws: fc.integer({ min: 0, max: pool.length - 1 }),
            items: fc.integer({ min: 0, max: 3 }),
            dayOffset: fc.integer({ min: -30, max: 30 }),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        async (ops) => {
          for (const op of ops) {
            const ws = pool[op.ws]!;
            const at = new Date(Date.UTC(2026, 10, 20) + op.dayOffset * 86_400_000);
            const i = await schedule(ws, { at });
            created.get(ws.workspaceId)!.add(i.id);
            await inWs(ws, async (s) => {
              const plan = await insertPlan(s, {
                interviewId: i.id,
                applicationId: ws.applicationId,
              });
              await addPlanItems(
                s,
                plan.id,
                Array.from({ length: op.items }, (_, n) => planItem(ws, `Question ${n} ${i.id}`)),
              );
            });
          }
          for (const ws of pool) {
            await inWs(ws, async (s) => {
              const listed = await listInterviews(
                s,
                { kind: "all" },
                {
                  limit: 1_000,
                  includeCancelled: true,
                },
              );
              expect(new Set(listed.map((r) => r.id))).toEqual(created.get(ws.workspaceId));
              for (const table of NEW_TABLES) {
                const rows = (await s.tx.select().from(table)) as { workspaceId: string }[];
                expect(rows.every((r) => r.workspaceId === ws.workspaceId)).toBe(true);
              }
            });
          }
        },
      ),
      { numRuns: 10 },
    );
  });
});
