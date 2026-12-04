import "server-only";
import { createHash } from "node:crypto";
import { loadSttTokenMinter } from "@ii/ai/stt";
import {
  appendSessionEvents,
  ensureMediaAsset,
  getApplication,
  getCaptureSettings,
  getConsent,
  getCurrentPlan,
  getNoticeVersion,
  getProfile,
  getSession,
  insertConsent,
  isParticipant,
  isSessionAlreadyActive,
  latestProfile,
  listChunks,
  listMediaAssets,
  liveMinutesThisMonth,
  listCompetencies,
  listRequirements,
  recordAudit,
  recordChunks,
  startInterviewSession,
  storeSessionRecord,
  transitionSession,
  updateCaptureSettings,
  updateMediaAsset,
  getUserSummaries,
  getInterview,
  getRole,
  listSegments,
  type InterviewSession,
  type Scope,
} from "@ii/database";
import { detectLanguage, errors, type Role } from "@ii/shared";
import { buildKey } from "@ii/storage";
import type {
  BriefingView,
  CaptureSettingsBody,
  ChunkUrlsBody,
  ChunkUrlsResponse,
  ConsentBody,
  DesktopInterviewItem,
  MediaChannel,
  MediaCompleteBody,
  MediaStateResponse,
  SessionEventsBody,
  SessionRecordBody,
  SessionView,
  StartSessionBody,
  SttTokenResponse,
} from "@ii/validation";
import { getEnv } from "../env";
import { enqueue } from "../jobs";
import { rateLimit } from "../rate-limit";
import { getStorage } from "../storage";
import { interviewViewer, requireInterview } from "./interview-access";
import { listInterviewsFor } from "./interviews";

/**
 * Desktop live sessions (spec 06 Req 2–7, 11, 12, 25, 26). Only the interviewer assigned to an
 * interview runs its session (D2): an owner or recruiter who isn't assigned gets NOT_FOUND, like
 * another workspace's ID. Every write is idempotent by its natural key; nothing here stores or
 * returns transcript text, audio, a storage key or a provider key.
 */

const me = (scope: Scope) => {
  const id = scope.ctx.userId;
  if (!id) throw errors.unauthenticated();
  return id;
};

/* ------------------------------------------------------------------------- capture settings */

export async function getCaptureSettingsView(scope: Scope) {
  const s = await getCaptureSettings(scope);
  return {
    settings: {
      recordingRetentionDays: s.recordingRetentionDays,
      transcriptRetentionDays: s.transcriptRetentionDays,
      practiceRetentionDays: s.practiceRetentionDays,
      practiceSessionCapUsd: s.practiceSessionCapUsd,
      practiceDailyCapUsd: s.practiceDailyCapUsd,
      liveMinutesQuotaMonth: s.liveMinutesQuotaMonth,
      sessionMaxMinutes: s.sessionMaxMinutes,
    },
    notice: {
      versionId: s.notice.id,
      version: s.notice.version,
      consentMode: s.notice.consentMode,
      recordingEnabled: s.notice.recordingEnabled,
      noticeText: s.notice.noticeText,
      readAloudScript: s.notice.readAloudScript,
      invitationLine: s.notice.invitationLine,
    },
  };
}

/** Owner update (Req 4.2): a notice change makes a new version; audited with field names only. */
export async function updateCaptureSettingsAs(scope: Scope, body: CaptureSettingsBody) {
  const res = await updateCaptureSettings(scope, body);
  if (res.changed.length)
    await recordAudit(scope, {
      action: "capture_settings.updated",
      resourceType: "workspace",
      resourceId: scope.ctx.workspaceId,
      metadata: { fields: res.changed },
    });
  if (res.newVersion)
    await recordAudit(scope, {
      action: "notice.version_created",
      resourceType: "workspace",
      resourceId: scope.ctx.workspaceId,
      metadata: { version: res.newVersion },
    });
  return getCaptureSettingsView(scope);
}

/* ------------------------------------------------------------------- list and briefing */

/** Assigned interviews only, for every role (D2): the participant view of `listInterviewsFor`. */
export async function listDesktopInterviews(
  scope: Scope,
  range: "today" | "week",
): Promise<DesktopInterviewItem[]> {
  const now = Date.now();
  const from = new Date(now - 12 * 3_600_000).toISOString();
  const to = new Date(now + (range === "today" ? 24 : 7 * 24) * 3_600_000).toISOString();
  const out: DesktopInterviewItem[] = [];
  for (const status of ["scheduled", "in_progress"] as const) {
    const list = await listInterviewsFor(scope, "interviewer", { status, from, to });
    for (const v of list.items)
      out.push({
        id: v.id,
        scheduledAt: v.scheduledAt,
        plannedDurationMin: v.plannedDurationMin,
        candidateName: v.candidateName,
        roleTitle: v.roleTitle,
        roundLabel: v.roundLabel,
        status,
        inProgressElsewhere: status === "in_progress",
      });
  }
  return out.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

/** The interview, if the caller is its assigned interviewer (D2); else NOT_FOUND. */
async function requireAssigned(scope: Scope, role: Role, interviewId: string) {
  const { interview } = await requireInterview(scope, role, interviewId);
  if (!(await isParticipant(scope, interview.id, me(scope)))) throw errors.notFound("Interview");
  return interview;
}

export async function getBriefing(
  scope: Scope,
  role: Role,
  interviewId: string,
): Promise<BriefingView> {
  const interview = await requireAssigned(scope, role, interviewId);
  const [view] = (
    await listInterviewsFor(scope, "interviewer", { applicationId: interview.applicationId })
  ).items.filter((v) => v.id === interview.id);
  const application = await getApplication(scope, interview.applicationId);
  const plan = await getCurrentPlan(scope, interview.id);
  const profile = plan?.plan.profileId
    ? await getProfile(scope, plan.plan.profileId)
    : application
      ? await latestProfile(scope, application.candidateId)
      : null;
  const data = (profile?.data ?? {}) as Record<string, { id: string; text: string } | undefined> & {
    skills?: { id: string; text: string }[];
    experience?: {
      points?: { id: string; text: string }[];
      title?: { id: string; text: string };
    }[];
  };
  const facts: { factId: string; text: string }[] = [];
  for (const f of [
    data.headline,
    data.summary,
    ...(data.skills ?? []),
    ...(data.experience ?? []).flatMap((e) => [e.title, ...(e.points ?? [])]),
  ])
    if (f?.id && f.text) facts.push({ factId: f.id, text: f.text.slice(0, 400) });
  const requirements = application ? await listRequirements(scope, application.jobRoleId) : [];
  const settings = await getCaptureSettings(scope);
  await recordAudit(scope, {
    action: "interview.briefing_opened",
    resourceType: "interview",
    resourceId: interview.id,
  });
  return {
    interview: {
      id: interview.id,
      scheduledAt: interview.scheduledAt.toISOString(),
      plannedDurationMin: interview.plannedDurationMin,
      roundLabel: view?.roundLabel ?? interview.roundType,
    },
    candidate: {
      name: view?.candidateName ?? "Candidate",
      summary: data.summary?.text ?? data.headline?.text ?? null,
      facts: facts.slice(0, 40),
    },
    role: {
      title: view?.roleTitle ?? "",
      mustHaves: requirements
        .filter((r) => r.priority === "must")
        .map((r) => ({ id: r.id, text: r.text }))
        .slice(0, 40),
      targets: [
        ...requirements.map((r) => ({ id: r.id, text: r.text })),
        ...(interview.rubricVersionId
          ? (await listCompetencies(scope, [interview.rubricVersionId])).map((c) => ({
              id: c.id,
              text: c.name,
            }))
          : []),
      ].slice(0, 80),
    },
    plan:
      plan && plan.items.some((i) => !i.deletedAt)
        ? {
            items: plan.items
              .filter((i) => !i.deletedAt)
              .slice(0, 20)
              .map((i) => ({
                id: i.id,
                question: i.question,
                why: i.why || null,
                ai: i.origin === "ai",
                sources: i.sources,
                keyPoints: i.keyPoints,
              })),
          }
        : null,
    followUps: [],
    notice: {
      versionId: settings.notice.id,
      version: settings.notice.version,
      consentMode: settings.notice.consentMode,
      recordingEnabled: settings.notice.recordingEnabled,
      noticeText: settings.notice.noticeText,
      readAloudScript: settings.notice.readAloudScript,
    },
  };
}

/* ----------------------------------------------------------------- consent and the session */

export async function recordConsent(
  scope: Scope,
  role: Role,
  interviewId: string,
  body: ConsentBody,
) {
  const interview = await requireAssigned(scope, role, interviewId);
  if (interview.status !== "scheduled" && interview.status !== "in_progress")
    throw errors.sessionNotActive();
  const settings = await getCaptureSettings(scope);
  if (settings.notice.id !== body.noticeVersionId) throw errors.noticeChanged();
  const mode = settings.notice.consentMode;
  const agreement =
    mode === "notice_only"
      ? "not_asked"
      : body.outcome === "confirmed"
        ? body.candidateAgreement
        : (body.candidateAgreement ?? "declined");
  if (mode === "explicit_agreement" && body.outcome === "confirmed" && agreement !== "agreed")
    throw errors.validation({ candidateAgreement: "The candidate must agree before capture." });
  const consent = await insertConsent(scope, {
    interviewId: interview.id,
    noticeVersionId: settings.notice.id,
    consentMode: mode,
    outcome: body.outcome,
    candidateAgreement: (agreement ?? "not_asked") as "agreed" | "declined" | "not_asked",
    recordedBy: me(scope),
  });
  await recordAudit(scope, {
    action:
      body.outcome === "confirmed" ? "interview.consent_confirmed" : "interview.consent_declined",
    resourceType: "interview",
    resourceId: interview.id,
    metadata: { noticeVersion: settings.notice.version, mode },
  });
  return { consent: { id: consent.id, outcome: consent.outcome } };
}

export async function startSession(
  scope: Scope,
  role: Role,
  interviewId: string,
  body: StartSessionBody,
) {
  const interview = await requireAssigned(scope, role, interviewId);
  const settings = await getCaptureSettings(scope);
  if (
    settings.liveMinutesQuotaMonth !== null &&
    (await liveMinutesThisMonth(scope)) >= settings.liveMinutesQuotaMonth
  )
    throw errors.captureQuotaExceeded();
  let res;
  try {
    res = await startInterviewSession(scope, {
      interviewId: interview.id,
      consentId: body.consentId,
      userId: me(scope),
      captureMode: body.captureMode,
      appVersion: body.appVersion,
      device: body.device,
    });
  } catch (e) {
    if (isSessionAlreadyActive(e)) throw errors.sessionInProgress();
    throw e;
  }
  if ("error" in res) throw errors.consentRequired();
  const s = res.session;
  await recordAudit(scope, {
    action: "session.started",
    resourceType: "session",
    resourceId: s.id,
    metadata: { captureMode: s.captureMode },
  });
  return {
    session: {
      id: s.id,
      recordingEnabled: s.recordingEnabled,
      sessionMaxMinutes: settings.sessionMaxMinutes,
    },
  };
}

/** The caller's own interview session (assigned, bound consent), else NOT_FOUND. */
async function requireRunnable(scope: Scope, sessionId: string): Promise<InterviewSession> {
  const s = await getSession(scope, sessionId);
  const user = me(scope);
  if (!s || s.kind !== "interview" || s.startedBy !== user || !s.interviewId || !s.consentId)
    throw errors.notFound("Session");
  if (!(await isParticipant(scope, s.interviewId, user))) throw errors.notFound("Session");
  const consent = await getConsent(scope, s.consentId);
  if (!consent || consent.sessionId !== s.id) throw errors.notFound("Session");
  return s;
}

/** Tool and skill names in a requirement ("3+ years of Playwright or Cypress" → both). */
const TERM = /\b[A-Z][A-Za-z0-9.+#/-]{1,30}\b/g;

/**
 * ADR-032: hints for live transcription. The languages: the role's, English, and Arabic or
 * another language once the interview so far is clearly in it (tokens are renewed every few
 * minutes, so a later token knows). The keywords: the role's tools and skills. In person, the
 * microphone is in the room (far field).
 */
async function sttHints(scope: Scope, s: InterviewSession) {
  const interview = await getInterview(scope, s.interviewId!, { kind: "all" });
  const application = interview ? await getApplication(scope, interview.applicationId) : null;
  const role = application ? await getRole(scope, application.jobRoleId) : null;
  const requirements = application ? await listRequirements(scope, application.jobRoleId) : [];
  const competencies = interview?.rubricVersionId
    ? await listCompetencies(scope, [interview.rubricVersionId])
    : [];
  const said = (await listSegments(scope, s.id, { source: "live" }))
    .slice(-40)
    .map((x) => x.text ?? "")
    .join(" ");
  const heard = detectLanguage(said);
  const spoken = [...new Set([role?.interviewLanguage ?? "en", "en", ...(heard ? [heard] : [])])];
  // English alone isn't a hint worth giving: it would hold back a language not yet heard.
  const languages = spoken.length > 1 ? spoken : undefined;
  const keywords = [
    ...new Set([
      ...competencies.map((c) => c.name).filter((n) => n.length <= 40),
      ...requirements.flatMap((r) => r.text.match(TERM) ?? []),
    ]),
  ].slice(0, 40);
  return {
    ...(languages ? { languages } : {}),
    keywords,
    farField: s.captureMode === "in_person",
  };
}

export async function mintSessionToken(
  scope: Scope,
  sessionId: string,
  channel: MediaChannel,
): Promise<SttTokenResponse> {
  const s = await requireRunnable(scope, sessionId);
  if (s.status !== "in_progress") throw errors.sessionNotActive();
  const settings = await getCaptureSettings(scope);
  if (Date.now() - s.actualStartedAt.getTime() > settings.sessionMaxMinutes * 60_000)
    throw errors.captureQuotaExceeded();
  if (
    settings.liveMinutesQuotaMonth !== null &&
    (await liveMinutesThisMonth(scope)) >= settings.liveMinutesQuotaMonth
  )
    throw errors.captureQuotaExceeded();
  const minter = loadSttTokenMinter(getEnv());
  if (!minter) throw errors.aiNotConfigured();
  rateLimit(`stt:${s.id}`, 6, 60_000);
  const token = await minter.mint({ channel, ...(await sttHints(scope, s)) }).catch(() => {
    throw errors.sttUnavailable();
  });
  await recordAudit(scope, {
    action: "stt_token.minted",
    resourceType: "session",
    resourceId: s.id,
    metadata: { channel, mode: token.mode },
  });
  return {
    token: token.token,
    expiresAt: token.expiresAt.toISOString(),
    model: token.model,
    mode: token.mode,
  };
}

export async function appendEvents(scope: Scope, sessionId: string, body: SessionEventsBody) {
  const s = await requireRunnable(scope, sessionId);
  const added = await appendSessionEvents(scope, s.id, body.events);
  return { added };
}

export async function endSession(scope: Scope, sessionId: string) {
  const s = await requireRunnable(scope, sessionId);
  if (s.status !== "in_progress") return { session: { id: s.id, status: s.status } };
  const ended = await transitionSession(scope, s.id, "syncing", { reason: "ended" });
  await recordAudit(scope, { action: "session.ended", resourceType: "session", resourceId: s.id });
  return { session: { id: ended.id, status: ended.status } };
}

export async function storeRecord(scope: Scope, sessionId: string, body: SessionRecordBody) {
  const s = await requireRunnable(scope, sessionId);
  if (body.consentId !== s.consentId) throw errors.consentMismatch();
  if (s.status === "in_progress")
    await transitionSession(scope, s.id, "syncing", { reason: "ended" });
  const stored = await storeSessionRecord(scope, s.id, {
    durationMs: body.durationMs,
    endedAt: new Date(body.endedAt),
    screenShareWarningAcknowledged: body.screenShareWarningAcknowledged,
    questionsAsked: body.questionsAsked,
    finalCoverage: body.finalCoverage,
    audioQuality: body.audioQuality,
    record: {
      pauses: body.pauses,
      reconnects: body.reconnects,
      flags: body.flags,
      notes: body.notes,
      captureMode: body.captureMode,
    },
    appVersion: body.appVersion,
  });
  if (stored) {
    await enqueue(scope, "session.finalize", {
      workspaceId: scope.ctx.workspaceId,
      sessionId: s.id,
    });
    await recordAudit(scope, {
      action: "session.record_synced",
      resourceType: "session",
      resourceId: s.id,
    });
  }
  return { stored };
}

export async function retrySession(scope: Scope, sessionId: string) {
  const s = await requireRunnable(scope, sessionId);
  if (s.status !== "failed") throw errors.sessionStateInvalid();
  await transitionSession(scope, s.id, "syncing", { code: null });
  await enqueue(scope, "session.finalize", { workspaceId: scope.ctx.workspaceId, sessionId: s.id });
  await recordAudit(scope, {
    action: "session.retried",
    resourceType: "session",
    resourceId: s.id,
  });
  return { session: { id: s.id, status: "syncing" as const } };
}

/** Status and record (sessions.read; D15: hiring managers get this and nothing more). */
export async function getSessionView(
  scope: Scope,
  role: Role,
  sessionId: string,
): Promise<SessionView> {
  const s = await getSession(scope, sessionId);
  if (!s || s.kind !== "interview" || !s.interviewId) throw errors.notFound("Session");
  const visible = await getInterview(scope, s.interviewId, await interviewViewer(scope, role));
  if (!visible) throw errors.notFound("Session");
  const consent = s.consentId ? await getConsent(scope, s.consentId) : null;
  const notice = consent ? await getNoticeVersion(scope, consent.noticeVersionId) : null;
  const who = consent
    ? (await getUserSummaries(scope, [consent.recordedBy])).get(consent.recordedBy)
    : null;
  return {
    id: s.id,
    kind: "interview",
    interviewId: s.interviewId,
    status: s.status,
    failureCode: s.failureCode,
    captureMode: s.captureMode,
    recordingEnabled: s.recordingEnabled,
    startedAt: s.actualStartedAt.toISOString(),
    endedAt: s.endedAt?.toISOString() ?? null,
    durationMs: s.durationMs,
    questionsAsked: s.questionsAsked,
    consent: consent
      ? {
          recordedBy: who?.displayName ?? who?.email ?? "Interviewer",
          recordedAt: consent.recordedAt.toISOString(),
          noticeVersion: notice?.version ?? 1,
          mode: consent.consentMode,
        }
      : null,
  };
}

/* ------------------------------------------------------------------------- chunked upload */

async function mediaPrefix(scope: Scope, s: InterviewSession, channel: MediaChannel) {
  const interview = await getInterview(scope, s.interviewId!, { kind: "all" });
  const app = interview ? await getApplication(scope, interview.applicationId) : null;
  if (!app) throw errors.notFound("Session");
  return buildKey(scope.ctx.workspaceId, "candidates", app.candidateId, "sessions", s.id, channel);
}

export async function chunkUrls(
  scope: Scope,
  sessionId: string,
  channel: MediaChannel,
  body: ChunkUrlsBody,
): Promise<ChunkUrlsResponse> {
  const s = await requireRunnable(scope, sessionId);
  if (!s.recordingEnabled) throw errors.recordingOff();
  if (s.status === "completed") {
    // A retry after the upload already finished (a slow link can outlast the server's check):
    // every chunk is stored and verified with the same hash, so say so instead of refusing.
    const done = (await listMediaAssets(scope, s.id)).find((a) => a.channel === channel);
    const have = new Map(done ? (await listChunks(scope, done.id)).map((c) => [c.idx, c]) : []);
    const allStored = body.chunks.every((c) => {
      const r = have.get(c.idx);
      return !!r?.verifiedAt && r.sha256 === c.sha256 && r.sizeBytes === c.sizeBytes;
    });
    if (!allStored) throw errors.sessionStateInvalid();
    return { chunks: body.chunks.map((c) => ({ idx: c.idx, state: "stored" as const })) };
  }
  rateLimit(`chunks:${s.id}`, 20, 1_000);
  const prefix = await mediaPrefix(scope, s, channel);
  const asset = await ensureMediaAsset(scope, s.id, channel, `${prefix}/full`);
  const states = await recordChunks(scope, asset.id, body.chunks);
  if (states.some((x) => x.state === "conflict")) throw errors.chunkConflict();
  const storage = getStorage();
  const out: ChunkUrlsResponse["chunks"] = [];
  for (const c of body.chunks) {
    const st = states.find((x) => x.idx === c.idx)!;
    if (st.state === "stored") out.push({ idx: c.idx, state: "stored" });
    else {
      const signed = await storage.signUpload(
        { workspaceId: scope.ctx.workspaceId },
        {
          key: `${prefix}/c${c.idx}`,
          contentType: "audio/webm",
          contentLength: c.sizeBytes,
          ttlSeconds: 600,
        },
      );
      out.push({
        idx: c.idx,
        state: "upload",
        url: signed.url,
        expiresAt: signed.expiresAt.toISOString(),
      });
    }
  }
  return { chunks: out };
}

export async function mediaState(
  scope: Scope,
  sessionId: string,
  channel: MediaChannel,
): Promise<MediaStateResponse> {
  const s = await requireRunnable(scope, sessionId);
  const asset = (await listMediaAssets(scope, s.id)).find((a) => a.channel === channel);
  if (!asset)
    return { channel, uploadStatus: "uploading", verified: 0, missing: [], manifestSha256: null };
  const chunks = await listChunks(scope, asset.id);
  const have = new Set(chunks.map((c) => c.idx));
  // A chunk that isn't verified yet is missing only once `media.finalize` has looked for it:
  // before that it is just waiting to be checked, and listing it makes the app send it again.
  const checked = asset.finalizeAttempts > 0;
  const missing = [
    ...(checked ? chunks.filter((c) => !c.verifiedAt).map((c) => c.idx) : []),
    ...Array.from({ length: asset.chunkCount ?? 0 }, (_, i) => i).filter((i) => !have.has(i)),
  ];
  return {
    channel,
    uploadStatus: asset.uploadStatus,
    verified: chunks.filter((c) => c.verifiedAt).length,
    missing: [...new Set(missing)].sort((a, b) => a - b).slice(0, 10_000),
    manifestSha256: asset.manifestSha256,
  };
}

/** SHA-256 over the ordered chunk hashes (the manifest the desktop app computes too). */
export const manifestOf = (hashes: string[]) =>
  createHash("sha256").update(hashes.join("\n")).digest("hex");

export async function completeMedia(
  scope: Scope,
  sessionId: string,
  channel: MediaChannel,
  body: MediaCompleteBody,
) {
  const s = await requireRunnable(scope, sessionId);
  if (!s.recordingEnabled) throw errors.recordingOff();
  const asset = (await listMediaAssets(scope, s.id)).find((a) => a.channel === channel);
  if (!asset)
    throw errors.uploadIncomplete({
      missing: Array.from({ length: body.chunkCount }, (_, i) => i),
    });
  const chunks = await listChunks(scope, asset.id);
  const have = new Set(chunks.map((c) => c.idx));
  const missing = Array.from({ length: body.chunkCount }, (_, i) => i).filter((i) => !have.has(i));
  if (missing.length) throw errors.uploadIncomplete({ missing: missing.slice(0, 1000) });
  if (manifestOf(chunks.slice(0, body.chunkCount).map((c) => c.sha256)) !== body.manifestSha256)
    throw errors.uploadIncomplete({ reason: "manifest" });
  await updateMediaAsset(scope, asset.id, {
    chunkCount: body.chunkCount,
    sizeBytes: body.sizeBytes,
    durationMs: body.durationMs,
    manifestSha256: body.manifestSha256,
  });
  await enqueue(scope, "media.finalize", {
    workspaceId: scope.ctx.workspaceId,
    mediaAssetId: asset.id,
  });
  return { queued: true };
}
