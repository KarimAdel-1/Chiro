import { finalTranscript, type AiRuntime, type FinalTranscriptInput } from "@ii/ai";
import {
  getApplication,
  getInterview,
  getRole,
  getSession,
  latestProfile,
  listCompetencies,
  listMediaAssets,
  listRequirements,
  listSegments,
  recordAudit,
  replaceRecordingSegments,
  withWorkspace,
  type Database,
} from "@ii/database";
import { detectLanguage } from "@ii/shared";
import type { Storage } from "@ii/storage";
import { SessionJobPayload } from "@ii/validation";
import type { Job } from "pg-boss";
import type { Logger } from "pino";
import { cutPieces, TURN_PIECES, decodeToPcm, wavOf } from "./audio";

type Deps = {
  db: Database;
  storage: Storage;
  logger: Logger;
  ai: AiRuntime;
  ffmpeg?: string;
  enqueueAssessment: (workspaceId: string, sessionId: string) => Promise<void>;
};

/** Tool and skill names in a requirement ("3+ years of Playwright or Cypress" → both). */
const TERM = /\b[A-Z][A-Za-z0-9.+#/-]{1,30}\b/g;
const COMMON = new Set([
  ...["Experience", "Strong", "Knowledge", "Ability", "Years", "The", "And", "You", "We", "Our"],
  ...["English", "Arabic", "Communication", "Ownership", "Mentoring", "Testing", "Design"],
]);

/**
 * `transcript.final` (ADR-032): after an interview with a recording, transcribe the recording
 * again in pieces, split who spoke, and store it as the session's transcript. The analysis is
 * started afterwards in every case: with the final transcript when it worked, with the live one
 * otherwise (the run's failure is in the audit log, never candidate content).
 */
export async function processTranscriptFinal(deps: Deps, job: Pick<Job<unknown>, "id" | "data">) {
  const parsed = SessionJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const { workspaceId, sessionId } = parsed.data;
  const ctx = { workspaceId, userId: null };
  try {
    return await run(deps, workspaceId, sessionId);
  } catch (err) {
    deps.logger.warn(
      { job: "transcript.final", sessionId, err: (err as Error).message?.slice(0, 200) },
      "final transcript failed; the live transcript is used",
    );
    await withWorkspace(deps.db, ctx, (s) =>
      recordAudit(s, {
        action: "transcript.final_failed",
        resourceType: "session",
        resourceId: sessionId,
        metadata: { reason: "error" },
      }),
    ).catch(() => undefined);
    return { outcome: "failed" as const };
  } finally {
    await deps.enqueueAssessment(workspaceId, sessionId);
  }
}

async function run(deps: Deps, workspaceId: string, sessionId: string) {
  const ctx = { workspaceId, userId: null };
  if (!deps.ai.gateway.canTranscribe) return { outcome: "skipped" as const, reason: "no_model" };
  const loaded = await withWorkspace(deps.db, ctx, async (s) => {
    const session = await getSession(s, sessionId);
    if (!session || session.kind !== "interview" || session.status !== "completed") return null;
    const existing = await listSegments(s, sessionId, { source: "recording" });
    if (existing.length) return null;
    const assets = (await listMediaAssets(s, sessionId)).filter(
      (a) => a.uploadStatus === "complete" && (a.channel === "mic" || a.channel === "system"),
    );
    const live = (await listSegments(s, sessionId, { source: "live" })).filter((x) => x.text);
    const interview = session.interviewId
      ? await getInterview(s, session.interviewId, { kind: "all" })
      : null;
    const application = interview ? await getApplication(s, interview.applicationId) : null;
    const role = application ? await getRole(s, application.jobRoleId) : null;
    const requirements = application ? await listRequirements(s, application.jobRoleId) : [];
    const competencies = interview?.rubricVersionId
      ? await listCompetencies(s, [interview.rubricVersionId])
      : [];
    const profile = application ? await latestProfile(s, application.candidateId) : null;
    const skills = ((profile?.data as { skills?: { text?: string }[] } | undefined)?.skills ?? [])
      .map((x) => x.text ?? "")
      .filter((t) => t && t.length <= 40);
    return { session, assets, live, role, requirements, competencies, skills };
  });
  if (!loaded) return { outcome: "skipped" as const, reason: "not_needed" };
  const { session, assets, live, role } = loaded;
  if (!assets.length) return { outcome: "skipped" as const, reason: "no_recording" };

  // Hints: the languages spoken (the role's, English, and any the live text shows clearly) and
  // the role's tools and skills.
  const spoken = new Map<string, number>();
  for (const l of live) {
    const lang = detectLanguage(l.text ?? "");
    if (lang) spoken.set(lang, (spoken.get(lang) ?? 0) + 1);
  }
  const told = [...spoken.values()].reduce((a, b) => a + b, 0);
  // The language heard most comes first: listed after English, Arabic speech was sometimes
  // written as an English translation.
  const heard = [...spoken]
    .filter(([, n]) => n >= Math.max(3, told * 0.15))
    .sort((a, b) => b[1] - a[1])
    .map(([l]) => l);
  const languages = [...new Set([...heard, role?.interviewLanguage ?? "en", "en"])].slice(0, 3);
  // Tool and skill names only (Playwright, React, SQL). Competency names ("Communication")
  // are not words anyone needs spelled, and a long list is read back on near silence.
  const keywords = [
    ...new Set([
      ...loaded.requirements.flatMap((r) => r.text.match(TERM) ?? []).filter((w) => !COMMON.has(w)),
      ...loaded.skills.filter((s) => s.split(/\s+/).length <= 3),
    ]),
  ].slice(0, 30);

  const pieces: FinalTranscriptInput["pieces"] = [];
  for (const asset of assets) {
    const bytes = await deps.storage.getObject({ workspaceId }, { key: asset.storageKey });
    const pcm = await decodeToPcm(bytes, deps.ffmpeg);
    // A video call's channel is one speaker: one turn per piece, so the lines and their times
    // follow the conversation instead of 20-second blocks that glue turns together.
    for (const p of cutPieces(pcm, session.captureMode === "video_call" ? TURN_PIECES : {}))
      pieces.push({
        channel: asset.channel as "mic" | "system",
        startMs: p.startMs,
        endMs: p.endMs,
        audio: wavOf(pcm, p.startMs, p.endMs),
      });
  }
  if (!pieces.length) return { outcome: "skipped" as const, reason: "silent" };

  const result = await finalTranscript(deps.ai.runner, ctx, sessionId, {
    pieces,
    captureMode: session.captureMode === "video_call" ? "video_call" : "in_person",
    roleTitle: role?.title ?? "",
    languages,
    keywords,
    live: live.map((l) => ({
      startMs: l.startMs,
      endMs: l.endMs,
      speaker: l.speaker,
      text: l.text ?? "",
    })),
  });
  if (!result.ok || !result.segments.length) {
    await withWorkspace(deps.db, ctx, (s) =>
      recordAudit(s, {
        action: "transcript.final_failed",
        resourceType: "session",
        resourceId: sessionId,
        metadata: { reason: result.ok ? "empty" : result.code },
      }),
    );
    return { outcome: "failed" as const, reason: result.ok ? "empty" : result.code };
  }
  // Too many pieces lost: the live transcript is the better record.
  if (result.failedPieces > pieces.length * 0.3) {
    await withWorkspace(deps.db, ctx, (s) =>
      recordAudit(s, {
        action: "transcript.final_failed",
        resourceType: "session",
        resourceId: sessionId,
        metadata: { reason: "pieces_failed", failed: result.failedPieces, of: pieces.length },
      }),
    );
    return { outcome: "failed" as const, reason: "pieces_failed" };
  }
  const stored = await withWorkspace(deps.db, ctx, async (s) => {
    const n = await replaceRecordingSegments(s, sessionId, result.segments);
    await recordAudit(s, {
      action: "transcript.finalized",
      resourceType: "session",
      resourceId: sessionId,
      metadata: {
        segments: n,
        pieces: pieces.length,
        failedPieces: result.failedPieces,
        unsplitPieces: result.unsplitPieces,
        ...(result.splitError ? { splitError: result.splitError } : {}),
        languages,
        costUsd: result.costUsd,
      },
    });
    return n;
  });
  deps.logger.info(
    { job: "transcript.final", sessionId, segments: stored, pieces: pieces.length },
    "final transcript stored",
  );
  return { outcome: "stored" as const, segments: stored };
}
