import { and, desc, eq, sql } from "drizzle-orm";
import { DEFAULT_CAPTURE_SETTINGS, DEFAULT_NOTICE } from "@ii/shared";
import type { CaptureSettingsBody } from "@ii/validation";
import type { Scope } from "../context";
import {
  noticeVersions,
  workspaceCaptureSettings,
  type NoticeVersion,
  type WorkspaceCaptureSettings,
} from "../schema";

/**
 * Notice versions and capture settings (spec 06 Req 4). A notice version never changes: a change
 * of notice text, consent mode or recording creates version N+1 and makes it current. Sessions
 * keep the version their consent was given on.
 */

const wN = (scope: Scope) => eq(noticeVersions.workspaceId, scope.ctx.workspaceId);
const wS = (scope: Scope) => eq(workspaceCaptureSettings.workspaceId, scope.ctx.workspaceId);

/** New workspaces: notice version 1 and default settings, in the caller's transaction. */
export async function insertDefaultCaptureSettings(scope: Scope): Promise<void> {
  const [v1] = await scope.tx
    .insert(noticeVersions)
    .values({
      workspaceId: scope.ctx.workspaceId,
      version: 1,
      invitationLine: DEFAULT_NOTICE.invitationLine,
      noticeText: DEFAULT_NOTICE.noticeText,
      readAloudScript: DEFAULT_NOTICE.readAloudScript,
      consentMode: DEFAULT_NOTICE.consentMode,
      recordingEnabled: DEFAULT_NOTICE.recordingEnabled,
      createdBy: scope.ctx.userId,
    })
    .onConflictDoNothing({ target: [noticeVersions.workspaceId, noticeVersions.version] })
    .returning();
  const current = v1 ?? (await getNoticeVersionByNumber(scope, 1));
  if (!current) throw new Error("notice version 1 missing");
  await scope.tx
    .insert(workspaceCaptureSettings)
    .values({ workspaceId: scope.ctx.workspaceId, currentNoticeVersionId: current.id })
    .onConflictDoNothing({ target: workspaceCaptureSettings.workspaceId });
}

async function getNoticeVersionByNumber(scope: Scope, version: number) {
  const [row] = await scope.tx
    .select()
    .from(noticeVersions)
    .where(and(wN(scope), eq(noticeVersions.version, version)));
  return row ?? null;
}

export async function getNoticeVersion(scope: Scope, id: string): Promise<NoticeVersion | null> {
  const [row] = await scope.tx
    .select()
    .from(noticeVersions)
    .where(and(wN(scope), eq(noticeVersions.id, id)));
  return row ?? null;
}

export type CaptureSettingsWithNotice = WorkspaceCaptureSettings & { notice: NoticeVersion };

/** Settings and the current notice version. Creates the defaults if a workspace has none yet. */
export async function getCaptureSettings(scope: Scope): Promise<CaptureSettingsWithNotice> {
  const read = async () => {
    const [row] = await scope.tx
      .select({ settings: workspaceCaptureSettings, notice: noticeVersions })
      .from(workspaceCaptureSettings)
      .innerJoin(
        noticeVersions,
        and(
          eq(noticeVersions.workspaceId, workspaceCaptureSettings.workspaceId),
          eq(noticeVersions.id, workspaceCaptureSettings.currentNoticeVersionId),
        ),
      )
      .where(wS(scope));
    return row ? { ...row.settings, notice: row.notice } : null;
  };
  const existing = await read();
  if (existing) return existing;
  await insertDefaultCaptureSettings(scope);
  const created = await read();
  if (!created) throw new Error("capture settings missing");
  return created;
}

/**
 * Owner update (Req 4.2). A change of notice text, script, invitation line, consent mode or
 * recording creates a new immutable version; retention and caps only update the settings row.
 * Returns the names of the fields that changed (audit metadata: names only).
 */
export async function updateCaptureSettings(
  scope: Scope,
  body: CaptureSettingsBody,
): Promise<{ settings: CaptureSettingsWithNotice; changed: string[]; newVersion: number | null }> {
  // Serialise concurrent owner edits on the settings row.
  await scope.tx.execute(
    sql`SELECT 1 FROM ${workspaceCaptureSettings} WHERE workspace_id = ${scope.ctx.workspaceId} FOR UPDATE`,
  );
  const before = await getCaptureSettings(scope);
  const n = before.notice;
  const noticeChanged: string[] = [];
  if (body.noticeText !== n.noticeText) noticeChanged.push("noticeText");
  if (body.readAloudScript !== n.readAloudScript) noticeChanged.push("readAloudScript");
  if (body.invitationLine !== n.invitationLine) noticeChanged.push("invitationLine");
  if (body.consentMode !== n.consentMode) noticeChanged.push("consentMode");
  if (body.recordingEnabled !== n.recordingEnabled) noticeChanged.push("recordingEnabled");

  let noticeId = n.id;
  let newVersion: number | null = null;
  if (noticeChanged.length > 0) {
    const [latest] = await scope.tx
      .select({ version: noticeVersions.version })
      .from(noticeVersions)
      .where(wN(scope))
      .orderBy(desc(noticeVersions.version))
      .limit(1);
    newVersion = (latest?.version ?? 0) + 1;
    const [created] = await scope.tx
      .insert(noticeVersions)
      .values({
        workspaceId: scope.ctx.workspaceId,
        version: newVersion,
        invitationLine: body.invitationLine,
        noticeText: body.noticeText,
        readAloudScript: body.readAloudScript,
        consentMode: body.consentMode,
        recordingEnabled: body.recordingEnabled,
        createdBy: scope.ctx.userId,
      })
      .returning();
    noticeId = created!.id;
  }

  const settingsChanged: string[] = [];
  const pairs: [keyof CaptureSettingsBody, unknown][] = [
    ["recordingRetentionDays", before.recordingRetentionDays],
    ["transcriptRetentionDays", before.transcriptRetentionDays],
    ["practiceRetentionDays", before.practiceRetentionDays],
    ["practiceSessionCapUsd", before.practiceSessionCapUsd],
    ["practiceDailyCapUsd", before.practiceDailyCapUsd],
    ["liveMinutesQuotaMonth", before.liveMinutesQuotaMonth],
    ["sessionMaxMinutes", before.sessionMaxMinutes],
  ];
  for (const [k, v] of pairs) if (body[k] !== v) settingsChanged.push(k);

  await scope.tx
    .update(workspaceCaptureSettings)
    .set({
      currentNoticeVersionId: noticeId,
      recordingRetentionDays: body.recordingRetentionDays,
      transcriptRetentionDays: body.transcriptRetentionDays,
      practiceRetentionDays: body.practiceRetentionDays,
      practiceSessionCapUsd: body.practiceSessionCapUsd,
      practiceDailyCapUsd: body.practiceDailyCapUsd,
      liveMinutesQuotaMonth: body.liveMinutesQuotaMonth,
      sessionMaxMinutes: body.sessionMaxMinutes,
      updatedAt: new Date(),
    })
    .where(wS(scope));
  return {
    settings: await getCaptureSettings(scope),
    changed: [...noticeChanged, ...settingsChanged],
    newVersion,
  };
}

export { DEFAULT_CAPTURE_SETTINGS };
