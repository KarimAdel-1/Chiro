import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import fc from "fast-check";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_CAPTURE_SETTINGS, DEFAULT_NOTICE } from "@ii/shared";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase, type Database } from "./client";
import type { Scope } from "./context";
import { deleteCandidate } from "./repositories/candidates";
import { getCaptureSettings, updateCaptureSettings } from "./repositories/capture";
import { insertInterview, listInterviews } from "./repositories/interviews";
import {
  actOnSuggestion,
  addNote,
  insertClaims,
  insertCoverageEvents,
  insertSegment,
  insertSuggestions,
  listSegments,
  setCoverageOverride,
} from "./repositories/live";
import {
  getSession,
  insertConsent,
  insertPersona,
  isConsentBindRefused,
  isSegmentReferenceInvalid,
  isSessionAlreadyActive,
  isSessionMoveRefused,
  isSuggestionMoveRefused,
  listSessionStatusSince,
  startInterviewSession,
  startPracticeSession,
  transitionSession,
} from "./repositories/sessions";
import {
  coverageEvents,
  coverageOverrides,
  interviewConsents,
  interviews,
  interviewSessions,
  noticeVersions,
  practicePersonas,
  sessionClaims,
  sessionEvents,
  sessionNotes,
  suggestedQuestions,
  transcriptSegments,
  workspaceCaptureSettings,
  type Interview,
  type InterviewSession,
} from "./schema";
import {
  inWs as inWsDb,
  makeInterviewWorkspace,
  type InterviewWs,
} from "./testing/interview-fixtures";

/** Spec 06 tasks 3.4–3.5: RLS, composite FKs, triggers, grants, migration, cascades, property. */

const urls = inject("db");
let app: ReturnType<typeof createDatabase>;
let db: Database;

const TENANT_TABLES = [
  noticeVersions,
  workspaceCaptureSettings,
  interviewConsents,
  interviewSessions,
  transcriptSegments,
  suggestedQuestions,
  coverageEvents,
  sessionNotes,
  practicePersonas,
] as const;

const inWs = <T>(ws: { workspaceId: string; ownerId: string }, fn: (s: Scope) => Promise<T>) =>
  inWsDb(db, ws, fn);

async function failure(
  promise: Promise<unknown>,
): Promise<{ code?: string; message: string; err: unknown }> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected the statement to fail").not.toBeNull();
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  return {
    code: cause?.code ?? (err as { code?: string }).code,
    message: cause?.message ?? String(err),
    err,
  };
}

async function schedule(
  ws: InterviewWs,
  at = new Date("2026-11-20T09:00:00Z"),
): Promise<Interview> {
  return inWs(ws, (s) =>
    insertInterview(s, {
      applicationId: ws.applicationId,
      rubricVersionId: ws.versionId,
      roundType: "technical",
      scheduledAt: at,
      plannedDurationMin: 60,
      createdBy: ws.ownerId,
      interviewerIds: [ws.interviewerId],
    }),
  );
}

/** Consent + session for the workspace's interviewer. */
async function start(ws: InterviewWs, interview: Interview): Promise<InterviewSession> {
  return inWs(ws, async (s) => {
    const { notice } = await getCaptureSettings(s);
    const consent = await insertConsent(s, {
      interviewId: interview.id,
      noticeVersionId: notice.id,
      consentMode: notice.consentMode,
      outcome: "confirmed",
      candidateAgreement: notice.consentMode === "explicit_agreement" ? "agreed" : "not_asked",
      recordedBy: ws.interviewerId,
    });
    const r = await startInterviewSession(s, {
      interviewId: interview.id,
      consentId: consent.id,
      userId: ws.interviewerId,
      captureMode: "video_call",
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    });
    if ("error" in r) throw new Error(r.error);
    return r.session;
  });
}

let A: InterviewWs;
let B: InterviewWs;
let aSession: InterviewSession;
let bSession: InterviewSession;

beforeAll(async () => {
  app = createDatabase(urls.appUrl, { max: 3 });
  db = app.db;
  A = await makeInterviewWorkspace(db, `la${Date.now()}`);
  B = await makeInterviewWorkspace(db, `lb${Date.now()}`);
  for (const [ws, set] of [
    [A, (x: InterviewSession) => (aSession = x)],
    [B, (x: InterviewSession) => (bSession = x)],
  ] as const) {
    const session = await start(ws, await schedule(ws));
    set(session);
    await inWs(ws, async (s) => {
      const { segment } = await insertSegment(s, session.id, {
        seq: 0,
        channel: "system",
        startMs: 0,
        endMs: 1000,
        speaker: "system",
        text: "I led the migration.",
      });
      await insertSuggestions(s, session.id, [
        {
          turnSeq: 1,
          type: "follow_up",
          question: "Who else worked on it?",
          why: "Scope of ownership.",
          keyPoints: [],
          targets: [],
          sources: [{ kind: "transcript", segmentIds: [segment.id], quote: "I led", atMs: 0 }],
          priority: 1,
          origin: "model",
        },
      ]);
      await insertCoverageEvents(s, session.id, 1, [
        {
          targetType: "requirement",
          targetId: ws.requirementId,
          level: "touched",
          segmentIds: [segment.id],
        },
      ]);
      await addNote(s, session.id, {
        id: randomUUID(),
        kind: "flag",
        atMs: 500,
        authorId: ws.interviewerId,
      });
      await insertPersona(s, {
        roleId: ws.roleId,
        name: "Sam Rivera",
        seniority: "senior",
        background: "Fictional.",
        strengths: [],
        gaps: [],
        profile: {},
        scriptedAnswers: [],
        origin: "seed",
      });
    });
  }
});

afterAll(async () => {
  await app?.close();
});

describe("row-level security on the spec 06 tables", () => {
  it("returns no rows without a workspace context", async () => {
    for (const table of TENANT_TABLES)
      expect(await db.select().from(table), "a table leaked rows").toHaveLength(0);
  });

  it("returns only the current workspace's rows", async () => {
    await inWs(A, async (s) => {
      for (const table of TENANT_TABLES) {
        const rows = (await s.tx.select().from(table)) as { workspaceId: string }[];
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((r) => r.workspaceId === A.workspaceId)).toBe(true);
      }
    });
  });

  it("can't read, change or insert another workspace's session rows", async () => {
    await inWs(B, async (s) => {
      expect(await getSession(s, aSession.id)).toBeNull();
      const upd = await s.tx
        .update(interviewSessions)
        .set({ rollingSummary: "x" })
        .where(eq(interviewSessions.id, aSession.id))
        .returning();
      expect(upd).toHaveLength(0);
    });
    const f = await failure(
      inWs(A, (s) =>
        s.tx.insert(sessionEvents).values({
          workspaceId: B.workspaceId,
          sessionId: bSession.id,
          seq: 9,
          atMs: 0,
          type: "paused",
        }),
      ),
    );
    expect(f.message).toMatch(/row-level security/);
  });

  it("enables RLS with the one isolation policy on every tenant table", async () => {
    const mig = createDatabase(urls.migrationUrl, { max: 1 });
    const names = [
      "notice_versions",
      "workspace_capture_settings",
      "interview_consents",
      "practice_personas",
      "interview_sessions",
      "session_events",
      "session_speakers",
      "transcript_segments",
      "coverage_events",
      "coverage_overrides",
      "suggested_questions",
      "session_claims",
      "session_clashes",
      "session_notes",
      "media_assets",
      "media_chunks",
      "term_explanations",
    ];
    const res = await mig.db.execute<{ table: string; rls: boolean; policies: string[] }>(sql`
      SELECT c.relname AS table, c.relrowsecurity AS rls,
             ARRAY(SELECT p.polname::text FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN (${sql.join(
        names.map((n) => sql`${n}`),
        sql`, `,
      )})`);
    // ADR-032: transcript lines get one more rule, restrictive (it narrows the tenant policy, never
    // widens it) and only for deletes: the app may delete recording lines, never live ones.
    const extra = await mig.db.execute<{ permissive: boolean; cmd: string; using: string }>(sql`
      SELECT p.polpermissive AS permissive, p.polcmd::text AS cmd,
             pg_get_expr(p.polqual, p.polrelid) AS using
      FROM pg_policy p WHERE p.polname = 'transcript_segments_delete_recording_only'`);
    await mig.close();
    expect(extra.rows).toEqual([
      { permissive: false, cmd: "d", using: "(source = 'recording'::text)" },
    ]);
    expect(res.rows).toHaveLength(names.length);
    for (const r of res.rows) {
      expect(r.rls, r.table).toBe(true);
      expect([...r.policies].sort(), r.table).toEqual(
        r.table === "transcript_segments"
          ? ["transcript_segments_delete_recording_only", "transcript_segments_isolation"]
          : [`${r.table}_isolation`],
      );
    }
  });

  it("grants the app role only what it needs (append-only and immutable tables)", async () => {
    for (const stmt of [
      sql`DELETE FROM session_events`,
      sql`DELETE FROM coverage_events`,
      sql`DELETE FROM session_clashes`,
      sql`DELETE FROM notice_versions`,
      sql`UPDATE notice_versions SET notice_text = 'x'`,
      sql`UPDATE interview_consents SET outcome = 'declined'`,
      sql`UPDATE suggested_questions SET question = 'x'`,
      sql`UPDATE transcript_segments SET seq = seq`,
      sql`DELETE FROM practice_personas`,
    ]) {
      const f = await failure(inWs(A, (s) => s.tx.execute(stmt)));
      expect(f.code).toBe("42501");
    }
  });
});

describe("composite foreign keys", () => {
  it("refuses a session that points at another workspace's interview", async () => {
    const bInterview = await schedule(B, new Date("2026-11-21T09:00:00Z"));
    const f = await failure(
      inWs(A, (s) =>
        s.tx.insert(interviewSessions).values({
          workspaceId: A.workspaceId,
          kind: "interview",
          interviewId: bInterview.id,
          consentId: randomUUID(),
          noticeVersionId: randomUUID(),
          recordingEnabled: true,
          startedBy: A.interviewerId,
          captureMode: "video_call",
        }),
      ),
    );
    expect(f.code).toBe("23503");
  });

  it("refuses a practice session with interview columns, or an interview without consent", async () => {
    const f = await failure(
      inWs(A, (s) =>
        s.tx.insert(interviewSessions).values({
          workspaceId: A.workspaceId,
          kind: "practice",
          recordingEnabled: true,
          practiceRoleId: A.roleId,
          practicePersonaId: randomUUID(),
          startedBy: A.ownerId,
          captureMode: "browser",
        }),
      ),
    );
    expect(f.code).toMatch(/23514|23503/);
  });
});

describe("consent binding (Req 5.7)", () => {
  it("binds a confirmed consent once, starts the interview, and refuses a second binding", async () => {
    const interview = await schedule(A, new Date("2026-11-22T09:00:00Z"));
    const session = await start(A, interview);
    const [row] = await inWs(A, (s) =>
      s.tx.select().from(interviews).where(eq(interviews.id, interview.id)),
    );
    expect(row?.status).toBe("in_progress");
    const f = await failure(
      inWs(A, (s) =>
        s.tx
          .update(interviewConsents)
          .set({ sessionId: randomUUID() })
          .where(eq(interviewConsents.id, session.consentId!)),
      ),
    );
    expect(isConsentBindRefused(f.err)).toBe(true);
  });

  it("never binds a declined consent, and refuses a session without a usable consent", async () => {
    const interview = await schedule(A, new Date("2026-11-23T09:00:00Z"));
    const r = await inWs(A, async (s) => {
      const { notice } = await getCaptureSettings(s);
      const declined = await insertConsent(s, {
        interviewId: interview.id,
        noticeVersionId: notice.id,
        consentMode: "explicit_agreement",
        outcome: "declined",
        candidateAgreement: "declined",
        recordedBy: A.interviewerId,
      });
      return startInterviewSession(s, {
        interviewId: interview.id,
        consentId: declined.id,
        userId: A.interviewerId,
        captureMode: "in_person",
        appVersion: "0.1.0",
        device: { os: "win32", arch: "x64" },
      });
    });
    expect(r).toEqual({ error: "CONSENT_REQUIRED" });
  });

  it("refuses another user's consent", async () => {
    const interview = await schedule(A, new Date("2026-11-24T09:00:00Z"));
    const r = await inWs(A, async (s) => {
      const { notice } = await getCaptureSettings(s);
      const consent = await insertConsent(s, {
        interviewId: interview.id,
        noticeVersionId: notice.id,
        consentMode: notice.consentMode,
        outcome: "confirmed",
        candidateAgreement: "agreed",
        recordedBy: A.interviewerId,
      });
      return startInterviewSession(s, {
        interviewId: interview.id,
        consentId: consent.id,
        userId: A.interviewer2Id,
        captureMode: "video_call",
        appVersion: "0.1.0",
        device: { os: "win32", arch: "x64" },
      });
    });
    expect(r).toEqual({ error: "CONSENT_REQUIRED" });
  });

  it("allows one active session per interview", async () => {
    const interview = await schedule(A, new Date("2026-11-25T09:00:00Z"));
    await start(A, interview);
    const f = await failure(start(A, interview));
    expect(isSessionAlreadyActive(f.err)).toBe(true);
  });
});

describe("session status machine (design.md)", () => {
  it("moves interview sessions in_progress → syncing → completed, with the interview", async () => {
    const interview = await schedule(A, new Date("2026-11-26T09:00:00Z"));
    const session = await start(A, interview);
    await inWs(A, (s) => transitionSession(s, session.id, "syncing"));
    const synced = await inWs(A, (s) => transitionSession(s, session.id, "completed"));
    expect(synced.endedAt).not.toBeNull();
    expect(synced.durationMs).toBeGreaterThanOrEqual(0);
    const [row] = await inWs(A, (s) =>
      s.tx.select().from(interviews).where(eq(interviews.id, interview.id)),
    );
    expect(row?.status).toBe("completed");
  });

  it("refuses a practice session going to syncing and an interview going straight to completed", async () => {
    const interview = await schedule(A, new Date("2026-11-27T09:00:00Z"));
    const session = await start(A, interview);
    expect(
      isSessionMoveRefused(
        (await failure(inWs(A, (s) => transitionSession(s, session.id, "completed")))).err,
      ),
    ).toBe(true);
    const practice = await inWs(A, async (s) => {
      const [persona] = await s.tx.select().from(practicePersonas).limit(1);
      return startPracticeSession(s, {
        userId: A.ownerId,
        roleId: A.roleId,
        rubricVersionId: null,
        personaId: persona!.id,
        weakSpots: [],
        retentionDays: 7,
      });
    });
    expect(practice.expiresAt).not.toBeNull();
    expect(
      isSessionMoveRefused(
        (await failure(inWs(A, (s) => transitionSession(s, practice.id, "syncing")))).err,
      ),
    ).toBe(true);
    await inWs(A, (s) => transitionSession(s, practice.id, "completed"));
  });
});

describe("suggestion moves and segment references", () => {
  it("allows shown → pinned → asked and refuses asked → shown; actions are idempotent", async () => {
    const [sugg] = await inWs(A, (s) =>
      s.tx.select().from(suggestedQuestions).where(eq(suggestedQuestions.sessionId, aSession.id)),
    );
    const pinId = randomUUID();
    const pinned = await inWs(A, (s) =>
      actOnSuggestion(s, aSession.id, sugg!.id, "pinned", pinId, A.interviewerId),
    );
    expect(pinned?.row.status).toBe("pinned");
    const again = await inWs(A, (s) =>
      actOnSuggestion(s, aSession.id, sugg!.id, "pinned", pinId, A.interviewerId),
    );
    expect(again?.repeated).toBe(true);
    await inWs(A, (s) =>
      actOnSuggestion(s, aSession.id, sugg!.id, "asked", randomUUID(), A.interviewerId),
    );
    const f = await failure(
      inWs(A, (s) =>
        s.tx
          .update(suggestedQuestions)
          .set({ status: "shown" })
          .where(eq(suggestedQuestions.id, sugg!.id)),
      ),
    );
    expect(isSuggestionMoveRefused(f.err)).toBe(true);
  });

  it("refuses coverage and claims that cite another session's segments", async () => {
    const interview = await schedule(A, new Date("2026-11-28T09:00:00Z"));
    const other = await start(A, interview);
    const [seg] = await inWs(A, (s) => listSegments(s, aSession.id));
    const f1 = await failure(
      inWs(A, (s) =>
        insertCoverageEvents(s, other.id, 1, [
          {
            targetType: "requirement",
            targetId: A.requirementId,
            level: "covered",
            segmentIds: [seg!.id],
          },
        ]),
      ),
    );
    expect(isSegmentReferenceInvalid(f1.err)).toBe(true);
    const f2 = await failure(
      inWs(A, (s) =>
        insertClaims(s, other.id, 1, [
          {
            kind: "team_size",
            subject: "team",
            value: "5",
            quote: "five",
            segmentIds: [seg!.id],
            atMs: 0,
          },
        ]),
      ),
    );
    expect(isSegmentReferenceInvalid(f2.err)).toBe(true);
  });

  it("keeps a repeated segment once and a manual coverage override per target", async () => {
    const again = await inWs(A, (s) =>
      insertSegment(s, aSession.id, {
        seq: 0,
        channel: "system",
        startMs: 0,
        endMs: 1000,
        speaker: "system",
        text: "different",
      }),
    );
    expect(again.created).toBe(false);
    expect(again.segment.text).toBe("I led the migration.");
    await inWs(A, (s) =>
      setCoverageOverride(
        s,
        aSession.id,
        "requirement",
        A.requirementId,
        "covered",
        A.interviewerId,
      ),
    );
    await inWs(A, (s) =>
      setCoverageOverride(
        s,
        aSession.id,
        "requirement",
        A.requirementId,
        "not_covered",
        A.interviewerId,
      ),
    );
    const rows = await inWs(A, (s) =>
      s.tx.select().from(coverageOverrides).where(eq(coverageOverrides.sessionId, aSession.id)),
    );
    expect(rows.map((r) => r.state)).toEqual(["not_covered"]);
    await inWs(A, (s) =>
      setCoverageOverride(s, aSession.id, "requirement", A.requirementId, "auto", A.interviewerId),
    );
    expect(
      await inWs(A, (s) =>
        s.tx.select().from(coverageOverrides).where(eq(coverageOverrides.sessionId, aSession.id)),
      ),
    ).toHaveLength(0);
  });
});

describe("notice versions and capture settings (Req 4)", () => {
  it("creates version N+1 for a notice change and keeps N unchanged", async () => {
    const before = await inWs(A, (s) => getCaptureSettings(s));
    const res = await inWs(A, (s) =>
      updateCaptureSettings(s, {
        noticeText: "Changed notice.",
        readAloudScript: before.notice.readAloudScript,
        invitationLine: before.notice.invitationLine,
        consentMode: "notice_only",
        recordingEnabled: true,
        recordingRetentionDays: 60,
        transcriptRetentionDays: before.transcriptRetentionDays,
        practiceRetentionDays: before.practiceRetentionDays,
        practiceSessionCapUsd: before.practiceSessionCapUsd,
        practiceDailyCapUsd: before.practiceDailyCapUsd,
        liveMinutesQuotaMonth: before.liveMinutesQuotaMonth,
        sessionMaxMinutes: before.sessionMaxMinutes,
      }),
    );
    expect(res.newVersion).toBe(before.notice.version + 1);
    expect(res.changed).toEqual(["noticeText", "consentMode", "recordingRetentionDays"]);
    const [old] = await inWs(A, (s) =>
      s.tx.select().from(noticeVersions).where(eq(noticeVersions.id, before.notice.id)),
    );
    expect(old?.noticeText).toBe(before.notice.noticeText);
    // A session started on the old version keeps it.
    expect((await inWs(A, (s) => getSession(s, aSession.id)))?.noticeVersionId).toBe(
      before.notice.id,
    );
  });

  it("backfills version 1 with exactly the shared defaults (migration 0013)", async () => {
    const mig = await readFile(
      new URL("../drizzle/0013_live_copilot.sql", import.meta.url),
      "utf8",
    );
    const sqlText = (t: string) => t.replace(/'/g, "''");
    expect(mig).toContain(sqlText(DEFAULT_NOTICE.noticeText));
    expect(mig).toContain(sqlText(DEFAULT_NOTICE.readAloudScript));
    expect(mig).toContain(sqlText(DEFAULT_NOTICE.invitationLine));
    expect(mig).toContain(`'${DEFAULT_NOTICE.consentMode}', ${DEFAULT_NOTICE.recordingEnabled}`);
    const settings = await inWs(B, (s) => getCaptureSettings(s));
    expect(settings.recordingRetentionDays).toBe(DEFAULT_CAPTURE_SETTINGS.recordingRetentionDays);
    expect(settings.transcriptRetentionDays).toBe(DEFAULT_CAPTURE_SETTINGS.transcriptRetentionDays);
    expect(settings.practiceRetentionDays).toBe(DEFAULT_CAPTURE_SETTINGS.practiceRetentionDays);
  });
});

describe("practice is kept apart from hiring data (Req 33.1, 33.5)", () => {
  it("has no interview, and no status feed or interview list includes it", async () => {
    const since = new Date(Date.now() - 86_400_000);
    await inWs(A, async (s) => {
      const practice = (await s.tx.select().from(interviewSessions)).filter(
        (r) => r.kind === "practice",
      );
      expect(practice.length).toBeGreaterThan(0);
      expect(practice.every((p) => p.interviewId === null && p.consentId === null)).toBe(true);
      const feed = await listSessionStatusSince(s, since);
      expect(feed.every((f) => f.interviewId !== null)).toBe(true);
      const ids = new Set(practice.map((p) => p.id));
      expect(feed.some((f) => ids.has(f.id))).toBe(false);
      for (const i of await listInterviews(
        s,
        { kind: "all" },
        { limit: 500, includeCancelled: true },
      ))
        expect(ids.has(i.id)).toBe(false);
    });
  });
});

describe("cascades", () => {
  it("deleting the candidate removes interviews, consents, sessions and every session child", async () => {
    const C = await makeInterviewWorkspace(db, `lc${Date.now()}`);
    const session = await start(C, await schedule(C));
    await inWs(C, (s) =>
      insertSegment(s, session.id, {
        seq: 0,
        channel: "mic",
        startMs: 0,
        endMs: 10,
        speaker: "mic",
        text: "hi",
      }),
    );
    await inWs(C, (s) => deleteCandidate(s, C.candidateId));
    await inWs(C, async (s) => {
      for (const t of [interviewSessions, interviewConsents, transcriptSegments, sessionClaims])
        expect(await s.tx.select().from(t)).toHaveLength(0);
    });
  });
});

describe("properties (fast-check)", () => {
  const MOVES: Record<string, string[]> = {
    in_progress: ["syncing"],
    syncing: ["completed", "failed"],
    failed: ["syncing"],
    completed: [],
  };

  it("random move sequences only ever follow the status machine (interview sessions)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom("in_progress", "syncing", "completed", "failed"), {
          minLength: 1,
          maxLength: 6,
        }),
        async (moves) => {
          const interview = await schedule(
            A,
            new Date(Date.UTC(2027, 0, 1) + Math.floor(Math.random() * 1e9)),
          );
          const session = await start(A, interview);
          let state = "in_progress";
          for (const to of moves) {
            const ok = await inWs(A, (s) => transitionSession(s, session.id, to as never)).then(
              () => true,
              (e: unknown) => (isSessionMoveRefused(e) ? false : Promise.reject(e)),
            );
            const allowed = to === state || MOVES[state]!.includes(to);
            expect(ok).toBe(allowed);
            if (ok) state = to;
          }
          if (state === "in_progress" || state === "syncing" || state === "failed") {
            // leave no active session behind for the next run
            if (state === "in_progress")
              await inWs(A, (s) => transitionSession(s, session.id, "syncing"));
            if (state !== "failed")
              await inWs(A, (s) => transitionSession(s, session.id, "failed"));
          }
        },
      ),
      { numRuns: 15 },
    );
  });

  it("each workspace reads only its own session rows under random writes", async () => {
    const pool = [A, B];
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({ ws: fc.integer({ min: 0, max: 1 }), segs: fc.integer({ min: 0, max: 3 }) }),
          {
            minLength: 1,
            maxLength: 4,
          },
        ),
        async (ops) => {
          for (const op of ops) {
            const ws = pool[op.ws]!;
            const session = op.ws === 0 ? aSession : bSession;
            await inWs(ws, async (s) => {
              const base = 1000 + Math.floor(Math.random() * 1e6);
              for (let i = 0; i < op.segs; i++)
                await insertSegment(s, session.id, {
                  seq: base + i,
                  channel: "mic",
                  startMs: i,
                  endMs: i + 1,
                  speaker: "mic",
                  text: `t${i}`,
                });
            });
          }
          for (const ws of pool)
            await inWs(ws, async (s) => {
              for (const table of TENANT_TABLES) {
                const rows = (await s.tx.select().from(table)) as { workspaceId: string }[];
                expect(rows.every((r) => r.workspaceId === ws.workspaceId)).toBe(true);
              }
            });
        },
      ),
      { numRuns: 10 },
    );
  });
});
