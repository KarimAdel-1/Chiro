import { and, asc, count, desc, eq, ilike, inArray, isNull, max, or, sql } from "drizzle-orm";
import type { Scope } from "../context";
import {
  applicationNotes,
  applications,
  candidateDocuments,
  candidateProfiles,
  candidates,
  jobRoles,
  pipelineStages,
  stageChanges,
  type Application,
  type ApplicationNote,
  type Candidate,
  type CandidateDocument,
  type CandidateProfile,
  type StageChange,
} from "../schema";
import { escapeLike, type RoleVisibility } from "./roles";

const cw = (scope: Scope) => eq(candidates.workspaceId, scope.ctx.workspaceId);
const aw = (scope: Scope) => eq(applications.workspaceId, scope.ctx.workspaceId);

export type CandidateFields = {
  fullName: string;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  links?: string[];
  source?: string | null;
  availability?: string | null;
};

/**
 * A candidate is visible to a limited user (hiring manager) when one of their applications is
 * on a visible role (spec 04 D3). `null` visibility = everyone in the workspace.
 */
function candidateVisible(scope: Scope, ids: RoleVisibility) {
  if (ids === null) return undefined;
  if (ids.length === 0) return sql`false`;
  return sql`EXISTS (SELECT 1 FROM ${applications} a WHERE a.workspace_id = ${scope.ctx.workspaceId}
    AND a.candidate_id = ${candidates.id} AND a.job_role_id IN (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}))`;
}

export async function insertCandidate(
  scope: Scope,
  input: CandidateFields & { createdBy: string },
): Promise<Candidate> {
  const [row] = await scope.tx
    .insert(candidates)
    .values({ workspaceId: scope.ctx.workspaceId, ...input })
    .returning();
  if (!row) throw new Error("insert candidate returned no row");
  return row;
}

export async function getCandidate(
  scope: Scope,
  candidateId: string,
  visibleIds: RoleVisibility = null,
): Promise<Candidate | null> {
  const [row] = await scope.tx
    .select()
    .from(candidates)
    .where(and(cw(scope), eq(candidates.id, candidateId), candidateVisible(scope, visibleIds)));
  return row ?? null;
}

export async function updateCandidate(
  scope: Scope,
  candidateId: string,
  input: Partial<CandidateFields>,
): Promise<Candidate | null> {
  const [row] = await scope.tx
    .update(candidates)
    .set({ ...input, updatedAt: new Date() })
    .where(and(cw(scope), eq(candidates.id, candidateId)))
    .returning();
  return row ?? null;
}

/** Deletes the candidate and, through the composite FKs, everything derived from them. */
export async function deleteCandidate(scope: Scope, candidateId: string): Promise<boolean> {
  const rows = await scope.tx
    .delete(candidates)
    .where(and(cw(scope), eq(candidates.id, candidateId)))
    .returning({ id: candidates.id });
  return rows.length > 0;
}

export type CandidateRow = {
  candidateId: string;
  fullName: string;
  email: string | null;
  location: string | null;
  source: string | null;
  availability: string | null;
  candidateCreatedAt: Date;
  applicationId: string | null;
  roleId: string | null;
  roleTitle: string | null;
  roleTeam: string | null;
  stageId: string | null;
  stageKey: string | null;
  stageLabel: string | null;
  stageKind: "active" | "hired" | "closed" | null;
  stagePosition: number | null;
  stageChangedAt: Date | null;
  appliedAt: Date | null;
};

/**
 * Candidates list (Req 9.4, 12.2): one row per application, plus candidates without any
 * application (only when no role/stage filter applies). Search matches name or role title.
 */
export async function listCandidateRows(
  scope: Scope,
  opts: {
    visibleIds: RoleVisibility;
    q?: string;
    roleId?: string;
    stageKey?: string;
    /** `score`: confirmed score first (spec 03 D9), highest first, unscored last. */
    sort?: "recent" | "score";
    limit: number;
    offset: number;
  },
): Promise<{ rows: CandidateRow[]; total: number }> {
  const term = opts.q ? `%${escapeLike(opts.q)}%` : null;
  const filters = and(
    cw(scope),
    term ? or(ilike(candidates.fullName, term), ilike(jobRoles.title, term)) : undefined,
    opts.roleId ? eq(applications.jobRoleId, opts.roleId) : undefined,
    opts.stageKey ? eq(pipelineStages.key, opts.stageKey) : undefined,
    opts.visibleIds === null
      ? undefined
      : opts.visibleIds.length === 0
        ? sql`false`
        : inArray(applications.jobRoleId, opts.visibleIds),
  );
  const base = scope.tx
    .select({
      candidateId: candidates.id,
      fullName: candidates.fullName,
      email: candidates.email,
      location: candidates.location,
      source: candidates.source,
      availability: candidates.availability,
      candidateCreatedAt: candidates.createdAt,
      applicationId: applications.id,
      roleId: jobRoles.id,
      roleTitle: jobRoles.title,
      roleTeam: jobRoles.team,
      stageId: pipelineStages.id,
      stageKey: pipelineStages.key,
      stageLabel: pipelineStages.label,
      stageKind: pipelineStages.kind,
      stagePosition: pipelineStages.position,
      stageChangedAt: applications.stageChangedAt,
      appliedAt: applications.createdAt,
    })
    .from(candidates)
    .leftJoin(
      applications,
      and(
        eq(applications.workspaceId, candidates.workspaceId),
        eq(applications.candidateId, candidates.id),
      ),
    )
    .leftJoin(
      jobRoles,
      and(
        eq(jobRoles.workspaceId, applications.workspaceId),
        eq(jobRoles.id, applications.jobRoleId),
      ),
    )
    .leftJoin(
      pipelineStages,
      and(
        eq(pipelineStages.workspaceId, applications.workspaceId),
        eq(pipelineStages.id, applications.stageId),
      ),
    )
    .where(filters);

  // The latest current assessment's confirmed score of the application (D9).
  const confirmedScore = sql`(
    SELECT cs.score FROM candidate_scores cs
    JOIN assessments a ON a.workspace_id = cs.workspace_id AND a.id = cs.assessment_id
    WHERE cs.workspace_id = ${applications.workspaceId} AND cs.application_id = ${applications.id}
      AND cs.kind = 'confirmed' AND a.status <> 'superseded'
    ORDER BY a.created_at DESC LIMIT 1)`;
  const rows = await base
    .orderBy(
      ...(opts.sort === "score" ? [sql`${confirmedScore} DESC NULLS LAST`] : []),
      desc(sql`coalesce(${applications.createdAt}, ${candidates.createdAt})`),
      asc(candidates.id),
      asc(applications.id),
    )
    .limit(opts.limit)
    .offset(opts.offset);

  const [totalRow] = await scope.tx
    .select({ n: count() })
    .from(candidates)
    .leftJoin(
      applications,
      and(
        eq(applications.workspaceId, candidates.workspaceId),
        eq(applications.candidateId, candidates.id),
      ),
    )
    .leftJoin(
      jobRoles,
      and(
        eq(jobRoles.workspaceId, applications.workspaceId),
        eq(jobRoles.id, applications.jobRoleId),
      ),
    )
    .leftJoin(
      pipelineStages,
      and(
        eq(pipelineStages.workspaceId, applications.workspaceId),
        eq(pipelineStages.id, applications.stageId),
      ),
    )
    .where(filters);

  return { rows: rows as CandidateRow[], total: totalRow?.n ?? 0 };
}

/** Number of applications per stage key, for the list tabs and stats (visible roles only). */
export async function applicationCountsByStage(
  scope: Scope,
  visibleIds: RoleVisibility,
): Promise<Map<string, number>> {
  const rows = await scope.tx
    .select({ key: pipelineStages.key, n: count() })
    .from(applications)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.workspaceId, applications.workspaceId),
        eq(pipelineStages.id, applications.stageId),
      ),
    )
    .where(
      and(
        aw(scope),
        visibleIds === null
          ? undefined
          : visibleIds.length === 0
            ? sql`false`
            : inArray(applications.jobRoleId, visibleIds),
      ),
    )
    .groupBy(pipelineStages.key);
  return new Map(rows.map((r) => [r.key, r.n]));
}

/* ------------------------------------------------------------------------------ applications */

export async function insertApplication(
  scope: Scope,
  input: { candidateId: string; roleId: string; stageId: string; createdBy: string },
): Promise<Application> {
  const [row] = await scope.tx
    .insert(applications)
    .values({
      workspaceId: scope.ctx.workspaceId,
      candidateId: input.candidateId,
      jobRoleId: input.roleId,
      stageId: input.stageId,
      stageChangedBy: input.createdBy,
      createdBy: input.createdBy,
    })
    .returning();
  if (!row) throw new Error("insert application returned no row");
  return row;
}

export async function getApplication(
  scope: Scope,
  applicationId: string,
  visibleIds: RoleVisibility = null,
  opts: { forUpdate?: boolean } = {},
): Promise<Application | null> {
  const q = scope.tx
    .select()
    .from(applications)
    .where(
      and(
        aw(scope),
        eq(applications.id, applicationId),
        visibleIds === null
          ? undefined
          : visibleIds.length === 0
            ? sql`false`
            : inArray(applications.jobRoleId, visibleIds),
      ),
    );
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  return row ?? null;
}

export async function listApplicationsForCandidate(
  scope: Scope,
  candidateId: string,
  visibleIds: RoleVisibility,
) {
  return scope.tx
    .select({
      id: applications.id,
      roleId: jobRoles.id,
      roleTitle: jobRoles.title,
      roleTeam: jobRoles.team,
      stageId: pipelineStages.id,
      stageKey: pipelineStages.key,
      stageLabel: pipelineStages.label,
      stageKind: pipelineStages.kind,
      stageChangedAt: applications.stageChangedAt,
      createdAt: applications.createdAt,
    })
    .from(applications)
    .innerJoin(
      jobRoles,
      and(
        eq(jobRoles.workspaceId, applications.workspaceId),
        eq(jobRoles.id, applications.jobRoleId),
      ),
    )
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.workspaceId, applications.workspaceId),
        eq(pipelineStages.id, applications.stageId),
      ),
    )
    .where(
      and(
        aw(scope),
        eq(applications.candidateId, candidateId),
        visibleIds === null
          ? undefined
          : visibleIds.length === 0
            ? sql`false`
            : inArray(applications.jobRoleId, visibleIds),
      ),
    )
    .orderBy(asc(applications.createdAt));
}

/** Move to another stage: the application and its history row, in the caller's transaction. */
export async function moveApplicationStage(
  scope: Scope,
  input: {
    applicationId: string;
    fromStageId: string;
    toStageId: string;
    by: string;
    note: string | null;
  },
): Promise<StageChange> {
  const now = new Date();
  await scope.tx
    .update(applications)
    .set({
      stageId: input.toStageId,
      stageChangedAt: now,
      stageChangedBy: input.by,
      updatedAt: now,
    })
    .where(and(aw(scope), eq(applications.id, input.applicationId)));
  const [change] = await scope.tx
    .insert(stageChanges)
    .values({
      workspaceId: scope.ctx.workspaceId,
      applicationId: input.applicationId,
      fromStageId: input.fromStageId,
      toStageId: input.toStageId,
      changedBy: input.by,
      note: input.note,
    })
    .returning();
  if (!change) throw new Error("insert stage change returned no row");
  return change;
}

/**
 * Create an application together with its stage history, for imports and synthetic demo data
 * (spec 04 Req 13). It creates a record that already has a past; it never moves an existing
 * application, so stage changes stay human-only (Req 10.3). `history` is oldest first, and the
 * application ends in the last entry's stage.
 */
export async function insertApplicationWithHistory(
  scope: Scope,
  input: {
    candidateId: string;
    roleId: string;
    createdBy: string;
    history: { stageId: string; at: Date; by: string; note?: string | null }[];
  },
): Promise<Application> {
  const first = input.history[0];
  const last = input.history[input.history.length - 1];
  if (!first || !last) throw new Error("an application needs at least one stage");
  const [row] = await scope.tx
    .insert(applications)
    .values({
      workspaceId: scope.ctx.workspaceId,
      candidateId: input.candidateId,
      jobRoleId: input.roleId,
      stageId: last.stageId,
      stageChangedAt: last.at,
      stageChangedBy: last.by,
      createdBy: input.createdBy,
      createdAt: first.at,
      updatedAt: last.at,
    })
    .returning();
  if (!row) throw new Error("insert application returned no row");
  await scope.tx.insert(stageChanges).values(
    input.history.map((h, i) => ({
      workspaceId: scope.ctx.workspaceId,
      applicationId: row.id,
      fromStageId: i === 0 ? null : input.history[i - 1]!.stageId,
      toStageId: h.stageId,
      changedBy: h.by,
      note: h.note ?? null,
      createdAt: h.at,
    })),
  );
  return row;
}

/** The first history row of a new application (from = null). */
export async function insertInitialStageChange(
  scope: Scope,
  input: { applicationId: string; toStageId: string; by: string; at?: Date },
): Promise<void> {
  await scope.tx.insert(stageChanges).values({
    workspaceId: scope.ctx.workspaceId,
    applicationId: input.applicationId,
    fromStageId: null,
    toStageId: input.toStageId,
    changedBy: input.by,
    ...(input.at ? { createdAt: input.at } : {}),
  });
}

export async function listStageChanges(
  scope: Scope,
  applicationIds: string[],
): Promise<StageChange[]> {
  if (applicationIds.length === 0) return [];
  return scope.tx
    .select()
    .from(stageChanges)
    .where(
      and(
        eq(stageChanges.workspaceId, scope.ctx.workspaceId),
        inArray(stageChanges.applicationId, applicationIds),
      ),
    )
    .orderBy(desc(stageChanges.createdAt));
}

export async function insertNote(
  scope: Scope,
  input: { applicationId: string; authorId: string; body: string },
): Promise<ApplicationNote> {
  const [row] = await scope.tx
    .insert(applicationNotes)
    .values({ workspaceId: scope.ctx.workspaceId, ...input })
    .returning();
  if (!row) throw new Error("insert note returned no row");
  return row;
}

export async function listNotes(
  scope: Scope,
  applicationIds: string[],
): Promise<ApplicationNote[]> {
  if (applicationIds.length === 0) return [];
  return scope.tx
    .select()
    .from(applicationNotes)
    .where(
      and(
        eq(applicationNotes.workspaceId, scope.ctx.workspaceId),
        inArray(applicationNotes.applicationId, applicationIds),
      ),
    )
    .orderBy(desc(applicationNotes.createdAt));
}

/* ------------------------------------------------------------------------- documents, profiles */

const dw = (scope: Scope) => eq(candidateDocuments.workspaceId, scope.ctx.workspaceId);

export async function insertDocument(
  scope: Scope,
  input: {
    id?: string;
    candidateId: string;
    storageKey: string;
    mime: string;
    sizeBytes: number;
    sha256: string;
    originalName: string;
    uploadedBy: string;
  },
): Promise<CandidateDocument> {
  const [row] = await scope.tx
    .insert(candidateDocuments)
    .values({ workspaceId: scope.ctx.workspaceId, kind: "cv", ...input })
    .returning();
  if (!row) throw new Error("insert document returned no row");
  return row;
}

export async function getDocument(
  scope: Scope,
  documentId: string,
  opts: { candidateId?: string; forUpdate?: boolean } = {},
): Promise<CandidateDocument | null> {
  const q = scope.tx
    .select()
    .from(candidateDocuments)
    .where(
      and(
        dw(scope),
        eq(candidateDocuments.id, documentId),
        opts.candidateId ? eq(candidateDocuments.candidateId, opts.candidateId) : undefined,
      ),
    );
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  return row ?? null;
}

/** Documents of a candidate, newest first, without the extracted text. */
export async function listDocuments(scope: Scope, candidateId: string) {
  return scope.tx
    .select({
      id: candidateDocuments.id,
      kind: candidateDocuments.kind,
      mime: candidateDocuments.mime,
      sizeBytes: candidateDocuments.sizeBytes,
      originalName: candidateDocuments.originalName,
      status: candidateDocuments.status,
      errorCode: candidateDocuments.errorCode,
      textSource: candidateDocuments.textSource,
      textQuality: candidateDocuments.textQuality,
      uploadedBy: candidateDocuments.uploadedBy,
      createdAt: candidateDocuments.createdAt,
    })
    .from(candidateDocuments)
    .where(and(dw(scope), eq(candidateDocuments.candidateId, candidateId)))
    .orderBy(desc(candidateDocuments.createdAt));
}

/** Storage keys of a candidate's documents (to delete the files after the rows are gone). */
export async function documentKeysForCandidate(
  scope: Scope,
  candidateId: string,
): Promise<string[]> {
  const rows = await scope.tx
    .select({ key: candidateDocuments.storageKey })
    .from(candidateDocuments)
    .where(and(dw(scope), eq(candidateDocuments.candidateId, candidateId)));
  return rows.map((r) => r.key);
}

export async function updateDocument(
  scope: Scope,
  documentId: string,
  input: {
    status?: CandidateDocument["status"];
    extractedText?: string | null;
    errorCode?: string | null;
    /** Spec 04 Req 15: where the text came from and the quality check's result. */
    textSource?: "extracted" | "ocr" | null;
    textQuality?: unknown;
  },
): Promise<CandidateDocument | null> {
  const [row] = await scope.tx
    .update(candidateDocuments)
    .set({ ...input, updatedAt: new Date() })
    .where(and(dw(scope), eq(candidateDocuments.id, documentId)))
    .returning();
  return row ?? null;
}

const pw = (scope: Scope) => eq(candidateProfiles.workspaceId, scope.ctx.workspaceId);

export async function latestProfile(
  scope: Scope,
  candidateId: string,
): Promise<CandidateProfile | null> {
  const [row] = await scope.tx
    .select()
    .from(candidateProfiles)
    .where(and(pw(scope), eq(candidateProfiles.candidateId, candidateId)))
    .orderBy(desc(candidateProfiles.version))
    .limit(1);
  return row ?? null;
}

/** One profile version by ID (the one a prep plan read, spec 05 Req 15.2). */
export async function getProfile(
  scope: Scope,
  profileId: string,
): Promise<CandidateProfile | null> {
  const [row] = await scope.tx
    .select()
    .from(candidateProfiles)
    .where(and(pw(scope), eq(candidateProfiles.id, profileId)));
  return row ?? null;
}

export async function listProfileVersions(scope: Scope, candidateId: string) {
  return scope.tx
    .select({
      id: candidateProfiles.id,
      version: candidateProfiles.version,
      origin: candidateProfiles.origin,
      reviewedBy: candidateProfiles.reviewedBy,
      reviewedAt: candidateProfiles.reviewedAt,
      createdAt: candidateProfiles.createdAt,
    })
    .from(candidateProfiles)
    .where(and(pw(scope), eq(candidateProfiles.candidateId, candidateId)))
    .orderBy(desc(candidateProfiles.version));
}

/** Append a new profile version (profiles are never edited in place; Req 8.8). */
export async function insertProfile(
  scope: Scope,
  input: {
    candidateId: string;
    documentId: string | null;
    origin: CandidateProfile["origin"];
    data: Record<string, unknown>;
    parser?: Record<string, unknown> | null;
    reviewedBy?: string | null;
    reviewedAt?: Date | null;
  },
): Promise<CandidateProfile> {
  // Serialise version numbering per candidate (a reviewer's save and a parse job can write at
  // the same time); without the lock both read the same max and one hits the unique constraint.
  await scope.tx
    .select({ id: candidates.id })
    .from(candidates)
    .where(
      and(eq(candidates.workspaceId, scope.ctx.workspaceId), eq(candidates.id, input.candidateId)),
    )
    .for("update");
  const [last] = await scope.tx
    .select({ v: max(candidateProfiles.version) })
    .from(candidateProfiles)
    .where(and(pw(scope), eq(candidateProfiles.candidateId, input.candidateId)));
  const [row] = await scope.tx
    .insert(candidateProfiles)
    .values({
      workspaceId: scope.ctx.workspaceId,
      candidateId: input.candidateId,
      documentId: input.documentId,
      version: (last?.v ?? 0) + 1,
      origin: input.origin,
      data: input.data,
      parser: input.parser ?? null,
      reviewedBy: input.reviewedBy ?? null,
      reviewedAt: input.reviewedAt ?? null,
    })
    .returning();
  if (!row) throw new Error("insert profile returned no row");
  return row;
}

/**
 * Checksum cache for CV parsing (Req 8.7): the newest AI profile parsed from another document in
 * this workspace with the same file checksum and the same extracted text (so its spans fit).
 */
export async function findAiProfileForChecksum(
  scope: Scope,
  input: { sha256: string; extractedText: string; excludeDocumentId: string },
): Promise<CandidateProfile | null> {
  const [row] = await scope.tx
    .select({ profile: candidateProfiles })
    .from(candidateProfiles)
    .innerJoin(
      candidateDocuments,
      and(
        eq(candidateDocuments.workspaceId, candidateProfiles.workspaceId),
        eq(candidateDocuments.id, candidateProfiles.documentId),
      ),
    )
    .where(
      and(
        pw(scope),
        eq(candidateProfiles.origin, "ai"),
        eq(candidateDocuments.sha256, input.sha256),
        eq(candidateDocuments.extractedText, input.extractedText),
        sql`${candidateDocuments.id} <> ${input.excludeDocumentId}`,
      ),
    )
    .orderBy(desc(candidateProfiles.createdAt))
    .limit(1);
  return row?.profile ?? null;
}

/** Whether this document already produced an AI profile (the parse job is then a no-op). */
export async function hasAiProfileForDocument(scope: Scope, documentId: string): Promise<boolean> {
  const [row] = await scope.tx
    .select({ id: candidateProfiles.id })
    .from(candidateProfiles)
    .where(
      and(
        pw(scope),
        eq(candidateProfiles.documentId, documentId),
        eq(candidateProfiles.origin, "ai"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Applications created in [from, to) on visible roles (Candidates screen "Applying ratio"). */
export async function countApplicationsCreated(
  scope: Scope,
  visibleIds: RoleVisibility,
  from: Date,
  to: Date,
): Promise<number> {
  const [row] = await scope.tx
    .select({ n: count() })
    .from(applications)
    .where(
      and(
        aw(scope),
        sql`${applications.createdAt} >= ${from} AND ${applications.createdAt} < ${to}`,
        visibleIds === null
          ? undefined
          : visibleIds.length === 0
            ? sql`false`
            : inArray(applications.jobRoleId, visibleIds),
      ),
    );
  return row?.n ?? 0;
}

/** Candidates with no application (for "All" counts). */
export async function countCandidatesWithoutApplication(scope: Scope): Promise<number> {
  const [row] = await scope.tx
    .select({ n: count() })
    .from(candidates)
    .leftJoin(
      applications,
      and(
        eq(applications.workspaceId, candidates.workspaceId),
        eq(applications.candidateId, candidates.id),
      ),
    )
    .where(and(cw(scope), isNull(applications.id)));
  return row?.n ?? 0;
}
