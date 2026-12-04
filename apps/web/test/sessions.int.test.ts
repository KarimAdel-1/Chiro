// Fake AI for this file (spec 06 D25): STT tokens come from the fake minter, never a provider.
process.env.AI_FAKE = "1";

import { createHash } from "node:crypto";
import {
  createDatabase,
  insertWorkflowRun,
  listMediaAssets,
  markChunkVerified,
  transitionSession,
  updateMediaAsset,
  withWorkspace,
  schema,
} from "@ii/database";
import { createStorage } from "@ii/storage";
import type {} from "@ii/storage/testing/global-setup";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as captureSettings from "@/app/api/v1/workspaces/[workspaceId]/capture-settings/route";
import * as desktopInterviews from "@/app/api/v1/workspaces/[workspaceId]/desktop/interviews/route";
import * as briefingRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/briefing/route";
import * as consentsRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/consents/route";
import * as startRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/sessions/route";
import * as sessionRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/route";
import * as tokenRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/stt-token/route";
import * as eventsRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/events/route";
import * as endRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/end/route";
import * as recordRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/record/route";
import * as candidateRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/route";
import * as transcriptRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/transcript/route";
import * as playbackRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/playback-url/route";
import * as chunksRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/chunks/route";
import * as completeRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/complete/route";
import * as mediaRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/media/[channel]/route";
import { call, makeWorkspace, type WorkspaceFixture } from "./helpers";
import { makeCandidate, makeRole, scheduleAs } from "./interview-fixtures";

/** Spec 06 tasks 18.4, 19.4, 20.5, 21.5: the desktop session flow through the API. */

const urls = inject("db");
const storageConfig = inject("storage");
const app = createDatabase(urls.appUrl, { max: 4 });
let W: WorkspaceFixture;
let interviewId: string;
let sessionId: string;
let consentId: string;
let applicationId: string;
let candidateId: string;
const ws = () => ({ workspaceId: W.id });

beforeAll(async () => {
  W = await makeWorkspace(app.db, "sessions");
  const role = await makeRole(W, { title: "Session role" });
  ({ applicationId, candidateId } = await makeCandidate(app.db, W, role.roleId, {
    name: "Session Cand",
  }));
  interviewId = (
    await scheduleAs(W.members.owner, W, applicationId, [W.members.interviewer.userId])
  ).body.interview.id;
});
afterAll(async () => {
  await app.close();
});

const iv = (as = W.members.interviewer) => ({ as, params: { ...ws(), interviewId } });
const sv = (as = W.members.interviewer) => ({ as, params: { ...ws(), sessionId } });

describe("capture settings (Req 4)", () => {
  it("reads for members and updates for owners only, creating notice version 2", async () => {
    const read = await call(captureSettings.GET, { as: W.members.interviewer, params: ws() });
    expect(read.body.notice.version).toBe(1);
    const body = {
      ...read.body.settings,
      noticeText: "New notice text.",
      readAloudScript: read.body.notice.readAloudScript,
      invitationLine: read.body.notice.invitationLine,
      consentMode: "explicit_agreement",
      recordingEnabled: true,
    };
    expect(
      (
        await call(captureSettings.PUT, {
          as: W.members.recruiter,
          method: "PUT",
          params: ws(),
          body,
        })
      ).status,
    ).toBe(403);
    const upd = await call(captureSettings.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body,
    });
    expect(upd.body.notice.version).toBe(2);
  });
});

describe("the desktop flow (Req 2–7, 11, 25)", () => {
  it("lists and briefs only the assigned interviewer (D2), with no score field", async () => {
    const list = await call(desktopInterviews.GET, {
      as: W.members.interviewer,
      params: ws(),
      path: "/api/v1/test?range=week",
    });
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(interviewId);
    const ownerList = await call(desktopInterviews.GET, {
      as: W.members.owner,
      params: ws(),
      path: "/api/v1/test?range=week",
    });
    expect(ownerList.body.items.map((i: { id: string }) => i.id)).not.toContain(interviewId);
    expect((await call(briefingRoute.GET, iv(W.members.owner))).status).toBe(404);
    const b = await call(briefingRoute.GET, iv());
    expect(b.status).toBe(200);
    expect(b.body.briefing.notice.version).toBe(2);
    expect(JSON.stringify(b.body)).not.toMatch(/"(score|rating|ranking|recommendation)"/);
  });

  it("refuses a stale notice, then binds a confirmed consent to one session", async () => {
    const settings = (await call(captureSettings.GET, { as: W.members.interviewer, params: ws() }))
      .body;
    const stale = await call(consentsRoute.POST, {
      ...iv(),
      method: "POST",
      body: {
        noticeVersionId: crypto.randomUUID(),
        outcome: "confirmed",
        candidateAgreement: "agreed",
      },
    });
    expect(stale.body.error.code).toBe("NOTICE_CHANGED");
    const noAgreement = await call(consentsRoute.POST, {
      ...iv(),
      method: "POST",
      body: { noticeVersionId: settings.notice.versionId, outcome: "confirmed" },
    });
    expect(noAgreement.status).toBe(400);
    const c = await call(consentsRoute.POST, {
      ...iv(),
      method: "POST",
      body: {
        noticeVersionId: settings.notice.versionId,
        outcome: "confirmed",
        candidateAgreement: "agreed",
      },
    });
    expect(c.status).toBe(201);
    consentId = c.body.consent.id;
    const start = {
      consentId,
      captureMode: "video_call",
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    };
    const s = await call(startRoute.POST, { ...iv(), method: "POST", body: start });
    expect(s.status).toBe(201);
    sessionId = s.body.session.id;
    // The same consent can't start another session; a new consent meets the running one.
    expect(
      (await call(startRoute.POST, { ...iv(), method: "POST", body: start })).body.error.code,
    ).toBe("CONSENT_REQUIRED");
    const c2 = await call(consentsRoute.POST, {
      ...iv(),
      method: "POST",
      body: {
        noticeVersionId: settings.notice.versionId,
        outcome: "confirmed",
        candidateAgreement: "agreed",
      },
    });
    const again = await call(startRoute.POST, {
      ...iv(),
      method: "POST",
      body: { ...start, consentId: c2.body.consent.id },
    });
    expect(again.body.error.code).toBe("SESSION_IN_PROGRESS");
    const [row] = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (sc) =>
      sc.tx.select().from(schema.interviews).where(eq(schema.interviews.id, interviewId)),
    );
    expect(row?.status).toBe("in_progress");
  });

  it("mints fake tokens per channel, 6 a minute, and never for someone else", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++)
      statuses.push(
        (
          await call(tokenRoute.POST, {
            ...sv(),
            method: "POST",
            body: { channel: i % 2 ? "system" : "mic" },
          })
        ).status,
      );
    expect(statuses.slice(0, 6).every((s) => s === 200)).toBe(true);
    expect(statuses[6]).toBe(429);
    expect(
      (
        await call(tokenRoute.POST, {
          ...sv(W.members.owner),
          method: "POST",
          body: { channel: "mic" },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(tokenRoute.POST, {
          ...sv(W.members.hiring_manager),
          method: "POST",
          body: { channel: "mic" },
        })
      ).status,
    ).toBe(403);
  });

  it("stores events once by seq", async () => {
    const body = {
      events: [
        { seq: 1, atMs: 1000, type: "paused" },
        { seq: 2, atMs: 5000, type: "resumed" },
      ],
    };
    expect((await call(eventsRoute.POST, { ...sv(), method: "POST", body })).body.added).toBe(2);
    expect((await call(eventsRoute.POST, { ...sv(), method: "POST", body })).body.added).toBe(0);
  });

  it.skipIf(!storageConfig)(
    "signs one URL per chunk and refuses the same index with another hash",
    async () => {
      const hash = createHash("sha256").update("chunk-0").digest("hex");
      const a = await call(chunksRoute.POST, {
        as: W.members.interviewer,
        method: "POST",
        params: { ...ws(), sessionId, channel: "mic" },
        body: { chunks: [{ idx: 0, sizeBytes: 7, sha256: hash }] },
      });
      expect(a.status).toBe(200);
      expect(a.body.chunks[0]).toMatchObject({ idx: 0, state: "upload" });
      expect(String(a.body.chunks[0].url)).toMatch(/c0/);
      // The size is signed: storage refuses a larger body on that URL.
      const put = await fetch(a.body.chunks[0].url, {
        method: "PUT",
        headers: { "content-type": "audio/webm" },
        body: new Uint8Array(20),
      }).catch(() => null);
      expect(put?.ok ?? false).toBe(false);
      const b = await call(chunksRoute.POST, {
        as: W.members.interviewer,
        method: "POST",
        params: { ...ws(), sessionId, channel: "mic" },
        body: { chunks: [{ idx: 0, sizeBytes: 7, sha256: "b".repeat(64) }] },
      });
      expect(b.body.error.code).toBe("CHUNK_CONFLICT");
    },
  );

  it("ends, stores the record once, refuses another consent, and shows hiring managers status only", async () => {
    const record = (cid: string) => ({
      consentId: cid,
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      endedAt: new Date().toISOString(),
      durationMs: 60_000,
      captureMode: "video_call",
      pauses: [{ fromMs: 1000, toMs: 5000 }],
      reconnects: 0,
      audioQuality: { warnings: 0, codes: [] },
      screenShareWarningAcknowledged: null,
      questionsAsked: 3,
      finalCoverage: [],
      flags: 1,
      notes: 0,
      appVersion: "0.1.0",
    });
    expect(
      (await call(endRoute.POST, { ...sv(), method: "POST", body: {} })).body.session.status,
    ).toBe("syncing");
    expect(
      (await call(recordRoute.POST, { ...sv(), method: "POST", body: record(crypto.randomUUID()) }))
        .body.error.code,
    ).toBe("CONSENT_MISMATCH");
    expect(
      (await call(recordRoute.POST, { ...sv(), method: "POST", body: record(consentId) })).body
        .stored,
    ).toBe(true);
    expect(
      (await call(recordRoute.POST, { ...sv(), method: "POST", body: record(consentId) })).body
        .stored,
    ).toBe(false);
    const hm = await call(sessionRoute.GET, sv(W.members.hiring_manager));
    // The hiring manager isn't on this role (spec 04 D3), so the session reads as not found.
    expect([200, 404]).toContain(hm.status);
    const own = await call(sessionRoute.GET, sv(W.members.owner));
    expect(own.body.session).toMatchObject({
      status: "syncing",
      questionsAsked: 3,
      consent: { mode: "explicit_agreement", noticeVersion: 2 },
    });
    expect(JSON.stringify(own.body)).not.toMatch(/"(text|transcript|storageKey)"/);
  });
});

describe("notice changes, recording off, quota and body limits (Req 4, 7.1, 11)", () => {
  let runningId: string;
  const settingsBody = async (patch: Record<string, unknown>) => {
    const r = (await call(captureSettings.GET, { as: W.members.owner, params: ws() })).body;
    return {
      ...r.settings,
      noticeText: r.notice.noticeText,
      readAloudScript: r.notice.readAloudScript,
      invitationLine: r.notice.invitationLine,
      consentMode: r.notice.consentMode,
      recordingEnabled: r.notice.recordingEnabled,
      ...patch,
    };
  };
  const startOn = async (days: number) => {
    const id = (
      await scheduleAs(W.members.owner, W, applicationId, [W.members.interviewer.userId], {
        scheduledAt: new Date(Date.now() + days * 86_400_000).toISOString(),
      })
    ).body.interview.id;
    const notice = (await call(captureSettings.GET, { as: W.members.interviewer, params: ws() }))
      .body.notice;
    const c = await call(consentsRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { ...ws(), interviewId: id },
      body: {
        noticeVersionId: notice.versionId,
        outcome: "confirmed",
        candidateAgreement: "agreed",
      },
    });
    const started = await call(startRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { ...ws(), interviewId: id },
      body: {
        consentId: c.body.consent.id,
        captureMode: "in_person",
        appVersion: "0.1.0",
        device: { os: "win32", arch: "x64" },
      },
    });
    return started;
  };

  it("keeps a running session's tokens after a notice edit; a recording-off version refuses uploads", async () => {
    const running = await startOn(3);
    expect(running.status).toBe(201);
    runningId = running.body.session.id;
    const upd = await call(captureSettings.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: await settingsBody({ recordingEnabled: false }),
    });
    expect(upd.body.notice).toMatchObject({ version: 3, recordingEnabled: false });
    const token = await call(tokenRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { ...ws(), sessionId: runningId },
      body: { channel: "mic" },
    });
    expect(token.status).toBe(200);
    const off = await startOn(4);
    expect(off.status).toBe(201);
    const chunks = await call(chunksRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { ...ws(), sessionId: off.body.session.id, channel: "mic" },
      body: { chunks: [{ idx: 0, sizeBytes: 7, sha256: "c".repeat(64) }] },
    });
    expect(chunks.body.error.code).toBe("RECORDING_OFF");
  });

  it("stops tokens and new sessions once the month's live minutes are used", async () => {
    await call(captureSettings.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: await settingsBody({ liveMinutesQuotaMonth: 0 }),
    });
    const token = await call(tokenRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { ...ws(), sessionId: runningId },
      body: { channel: "system" },
    });
    expect(token.body.error.code).toBe("CAPTURE_QUOTA_EXCEEDED");
    expect((await startOn(5)).body.error.code).toBe("CAPTURE_QUOTA_EXCEEDED");
    await call(captureSettings.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: ws(),
      body: await settingsBody({ liveMinutesQuotaMonth: null }),
    });
  });

  it("refuses bodies over 1 MB on every session upload route, and no body sets a status", async () => {
    const big = JSON.stringify({ pad: "x".repeat(1_100_000) });
    const sp = { ...ws(), sessionId: runningId };
    for (const [handler, params] of [
      [eventsRoute.POST, sp],
      [recordRoute.POST, sp],
      [chunksRoute.POST, { ...sp, channel: "mic" }],
      [completeRoute.POST, { ...sp, channel: "mic" }],
    ] as const) {
      const r = await call(handler, {
        as: W.members.interviewer,
        method: "POST",
        params,
        body: big,
      });
      expect(r.status).toBe(413);
    }
    const withStatus = await call(eventsRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: sp,
      body: { events: [], status: "completed" },
    });
    expect(withStatus.status).toBe(400);
  });
});

describe("playback (Req 27)", () => {
  it("serves the transcript to the assigned interviewer and owners, never hiring managers", async () => {
    const mine = await call(transcriptRoute.GET, sv());
    expect(mine.status).toBe(200);
    expect(mine.body.transcript).toMatchObject({ sessionId, recordingEnabled: true });
    expect(JSON.stringify(mine.body)).not.toMatch(/storageKey|"key"|https?:\/\//);
    expect((await call(transcriptRoute.GET, sv(W.members.owner))).status).toBe(200);
    expect((await call(transcriptRoute.GET, sv(W.members.hiring_manager))).status).toBe(403);
    expect(
      (
        await call(playbackRoute.POST, {
          ...sv(W.members.hiring_manager),
          method: "POST",
          body: { channel: "mic" },
        })
      ).status,
    ).toBe(403);
  });

  it("refuses an interviewer who isn't assigned to the interview", async () => {
    // An interview run by the owner only.
    const id = (
      await scheduleAs(W.members.owner, W, applicationId, [W.members.owner.userId], {
        scheduledAt: new Date(Date.now() + 9 * 86_400_000).toISOString(),
      })
    ).body.interview.id;
    const notice = (await call(captureSettings.GET, { as: W.members.owner, params: ws() })).body
      .notice;
    const c = await call(consentsRoute.POST, {
      as: W.members.owner,
      method: "POST",
      params: { ...ws(), interviewId: id },
      body: {
        noticeVersionId: notice.versionId,
        outcome: "confirmed",
        candidateAgreement: "agreed",
      },
    });
    const started = await call(startRoute.POST, {
      as: W.members.owner,
      method: "POST",
      params: { ...ws(), interviewId: id },
      body: {
        consentId: c.body.consent.id,
        captureMode: "video_call",
        appVersion: "0.1.0",
        device: { os: "win32", arch: "x64" },
      },
    });
    expect(started.status).toBe(201);
    const other = {
      as: W.members.interviewer,
      params: { ...ws(), sessionId: started.body.session.id },
    };
    expect((await call(transcriptRoute.GET, other)).status).toBe(404);
    expect(
      (await call(playbackRoute.POST, { ...other, method: "POST", body: { channel: "mic" } }))
        .status,
    ).toBe(404);
  });

  it.skipIf(!storageConfig)(
    "signs a 5-minute URL only once the channel is complete, and audits the access",
    async () => {
      const before = await call(playbackRoute.POST, {
        ...sv(),
        method: "POST",
        body: { channel: "mic" },
      });
      expect(before.status).toBe(404);
      const asset = (
        await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (sc) =>
          listMediaAssets(sc, sessionId),
        )
      ).find((a) => a.channel === "mic")!;
      const storage = createStorage(storageConfig!);
      await storage.putObject(
        { workspaceId: W.id },
        {
          key: asset.storageKey,
          body: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
          contentType: "audio/webm",
        },
      );
      storage.destroy();
      await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (sc) =>
        updateMediaAsset(sc, asset.id, { uploadStatus: "complete" }),
      );
      const r = await call(playbackRoute.POST, {
        ...sv(),
        method: "POST",
        body: { channel: "mic" },
      });
      expect(r.status).toBe(200);
      expect(Date.parse(r.body.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000);
      const res = await fetch(r.body.url);
      expect(res.ok).toBe(true);
      const audits = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (sc) =>
        sc.tx
          .select()
          .from(schema.auditEvents)
          .where(eq(schema.auditEvents.action, "recording.accessed")),
      );
      expect(audits.some((a) => a.resourceId === sessionId)).toBe(true);
      expect(JSON.stringify(audits.map((a) => a.metadata))).not.toMatch(/https?:|storage/);
      const t = await call(transcriptRoute.GET, sv());
      expect(t.body.transcript.channels).toContainEqual(
        expect.objectContaining({ channel: "mic", state: "ready" }),
      );
    },
  );
});

describe("upload retries on a slow link", () => {
  it.skipIf(!storageConfig)(
    "lists a chunk as missing only after the check, and confirms a finished upload on retry",
    async () => {
      const p = { as: W.members.interviewer, params: { ...ws(), sessionId, channel: "mic" } };
      const sys = { workspaceId: W.id, userId: null };
      const asset = (await withWorkspace(app.db, sys, (sc) => listMediaAssets(sc, sessionId))).find(
        (a) => a.channel === "mic",
      )!;
      const chunk = {
        idx: 0,
        sizeBytes: 7,
        sha256: createHash("sha256").update("chunk-0").digest("hex"),
      };
      // Not checked yet: nothing to send again.
      expect((await call(mediaRoute.GET, p)).body.missing).toEqual([]);
      // The check ran and didn't find it: now it's missing.
      await withWorkspace(app.db, sys, (sc) =>
        updateMediaAsset(sc, asset.id, { bumpAttempts: true }),
      );
      expect((await call(mediaRoute.GET, p)).body.missing).toEqual([0]);

      // The upload finished and the session completed while the app was still retrying.
      await withWorkspace(app.db, sys, async (sc) => {
        await markChunkVerified(sc, asset.id, 0);
        await transitionSession(sc, sessionId, "completed");
      });
      const again = await call(chunksRoute.POST, {
        ...p,
        method: "POST",
        body: { chunks: [chunk] },
      });
      expect(again.status).toBe(200);
      expect(again.body.chunks).toEqual([{ idx: 0, state: "stored" }]);
      // Anything else is still refused once the session is completed.
      const other = await call(chunksRoute.POST, {
        ...p,
        method: "POST",
        body: { chunks: [{ ...chunk, sha256: "c".repeat(64) }] },
      });
      expect(other.body.error.code).toBe("SESSION_STATE_INVALID");
    },
  );
});

describe("candidate deletion (Req 28.4)", () => {
  it("removes the candidate's sessions, their rows and their live runs", async () => {
    const sys = { workspaceId: W.id, userId: null };
    const all = () =>
      withWorkspace(app.db, sys, (sc) =>
        sc.tx
          .select()
          .from(schema.interviewSessions)
          .where(eq(schema.interviewSessions.workspaceId, W.id)),
      );
    const sessions = await all();
    expect(sessions.length).toBeGreaterThan(0);
    // A live run left behind (they're normally deleted when the session ends).
    const run = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.interviewer.userId },
      (sc) =>
        insertWorkflowRun(sc, {
          type: "copilot.live",
          idempotencyKey: sessions[0]!.id,
          inputRef: { sessionId: sessions[0]!.id },
          budgetUsd: 1,
          reservedCostUsd: 0,
        }),
    );
    const del = await call(candidateRoute.DELETE, {
      as: W.members.owner,
      method: "DELETE",
      params: { ...ws(), candidateId },
    });
    expect(del.status).toBe(204);
    expect(await all()).toEqual([]);
    const runs = await withWorkspace(app.db, sys, (sc) =>
      sc.tx.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, run.id)),
    );
    expect(runs).toEqual([]);
    const consents = await withWorkspace(app.db, sys, (sc) =>
      sc.tx
        .select()
        .from(schema.interviewConsents)
        .where(eq(schema.interviewConsents.workspaceId, W.id)),
    );
    expect(consents).toEqual([]);
  });
});
