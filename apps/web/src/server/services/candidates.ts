import "server-only";
import {
  applicationCountsByStage,
  confirmedScoresForApplications,
  countApplicationsCreated,
  countCandidatesWithoutApplication,
  deleteCandidate,
  documentKeysForCandidate,
  getCandidate,
  getRole,
  insertCandidate,
  latestProfile,
  listApplicationsForCandidate,
  listCandidateRows,
  listDocuments,
  listMembers,
  hasAiProfileForDocument,
  latestWorkflowRunFor,
  deleteWorkflowRunsForInput,
  listSessionIdsForApplications,
  planRefsForCandidate,
  recordAudit,
  updateCandidate,
  type Candidate,
  type Scope,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";
import { NOT_SCORED, type Score } from "@/lib/views/score";
import {
  CandidateProfileData,
  JOBS,
  type CandidateListQuery,
  type CreateCandidateInput,
  type UpdateCandidateInput,
} from "@ii/validation";
import type {
  ApplicationView,
  CandidateDetailView,
  CandidateListView,
  CandidateRowView,
  DocumentView,
  ProfileView,
} from "@/lib/views/candidates";
import { enqueue } from "../jobs";
import { startApplication } from "./applications";
import { visibleRoleIds } from "./visibility";

export const CANDIDATE_PAGE_SIZE = 25;
/** The board shows every application at once, up to this many (oldest stage changes last). */
export const BOARD_LIMIT = 400;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** New applications in the last 7 days vs the 7 days before (visible roles only). */
export async function applicationWeeks(
  scope: Scope,
  role: Role,
  now = new Date(),
): Promise<{ current: number; previous: number }> {
  const visible = await visibleRoleIds(scope, role);
  const weekAgo = new Date(now.getTime() - WEEK_MS);
  const twoWeeksAgo = new Date(now.getTime() - 2 * WEEK_MS);
  return {
    current: await countApplicationsCreated(scope, visible, weekAgo, now),
    previous: await countApplicationsCreated(scope, visible, twoWeeksAgo, weekAgo),
  };
}

/** Candidates list (Req 9.4, 12.2): one row per application, filtered and paginated. */
export async function listCandidates(
  scope: Scope,
  role: Role,
  query: CandidateListQuery,
): Promise<CandidateListView> {
  const visibleIds = await visibleRoleIds(scope, role);
  const board = query.view === "board";
  const { rows, total } = await listCandidateRows(scope, {
    visibleIds,
    q: query.q || undefined,
    roleId: query.role,
    // The board's columns are the stages, so it never filters by one.
    stageKey: board ? undefined : query.stage,
    sort: query.sort,
    limit: board ? BOARD_LIMIT : CANDIDATE_PAGE_SIZE,
    offset: board ? 0 : (query.page - 1) * CANDIDATE_PAGE_SIZE,
  });
  const byStage = await applicationCountsByStage(scope, visibleIds);
  // Spec 03 D9: confirmed scores only (never a draft).
  const scores = await confirmedScoresForApplications(
    scope,
    rows.flatMap((r) => (r.applicationId ? [r.applicationId] : [])),
  );
  // Candidates with no application are only listed for unrestricted users (they're on no role).
  const withoutApplication =
    visibleIds === null ? await countCandidatesWithoutApplication(scope) : 0;
  return {
    rows: rows.map((r): CandidateRowView => ({
      candidateId: r.candidateId,
      fullName: r.fullName,
      email: r.email,
      location: r.location,
      source: r.source,
      availability: r.availability,
      candidateCreatedAt: r.candidateCreatedAt.toISOString(),
      application:
        r.applicationId && r.roleId && r.stageId
          ? {
              id: r.applicationId,
              roleId: r.roleId,
              roleTitle: r.roleTitle ?? "",
              roleTeam: r.roleTeam,
              stage: {
                id: r.stageId,
                key: r.stageKey ?? "",
                label: r.stageLabel ?? "",
                kind: r.stageKind ?? "active",
                position: r.stagePosition ?? 0,
              },
              stageChangedAt: (r.stageChangedAt ?? r.candidateCreatedAt).toISOString(),
              appliedAt: (r.appliedAt ?? r.candidateCreatedAt).toISOString(),
              score: toScore(scores.get(r.applicationId)),
            }
          : null,
    })),
    total,
    page: query.page,
    pageSize: CANDIDATE_PAGE_SIZE,
    counts: { byStage: Object.fromEntries(byStage), withoutApplication },
  };
}

/** A confirmed score row as the screens show it (agents.md §3 states). */
export function toScore(s: { score: number | null; coverage: number } | undefined): Score {
  if (!s) return NOT_SCORED;
  if (s.score === null) return { value: null, coverage: s.coverage, state: "insufficient" };
  return { value: s.score, coverage: s.coverage, state: "confirmed" };
}

/** Load a candidate the caller may see, or throw NOT_FOUND (hiring managers: D3). */
export async function requireVisibleCandidate(
  scope: Scope,
  role: Role,
  candidateId: string,
): Promise<Candidate> {
  const visible = await visibleRoleIds(scope, role);
  const row = await getCandidate(scope, candidateId, visible);
  if (!row) throw errors.notFound("Candidate");
  return row;
}

export async function getCandidateDetail(
  scope: Scope,
  role: Role,
  candidateId: string,
): Promise<CandidateDetailView> {
  const visible = await visibleRoleIds(scope, role);
  const row = await getCandidate(scope, candidateId, visible);
  if (!row) throw errors.notFound("Candidate");

  const applications = (await listApplicationsForCandidate(scope, candidateId, visible)).map(
    (a): ApplicationView => ({
      id: a.id,
      roleId: a.roleId,
      roleTitle: a.roleTitle,
      roleTeam: a.roleTeam,
      stage: { id: a.stageId, key: a.stageKey, label: a.stageLabel, kind: a.stageKind },
      stageChangedAt: a.stageChangedAt.toISOString(),
      createdAt: a.createdAt.toISOString(),
    }),
  );
  const documents: DocumentView[] = [];
  for (const d of await listDocuments(scope, candidateId)) {
    documents.push({
      id: d.id,
      kind: d.kind,
      mime: d.mime,
      sizeBytes: d.sizeBytes,
      originalName: d.originalName,
      status: d.status,
      errorCode: d.status === "extraction_failed" ? d.errorCode : null,
      textSource:
        d.status === "extracted" && (d.textSource === "ocr" || d.textSource === "extracted")
          ? d.textSource
          : null,
      textWarning:
        d.status === "extracted" &&
        d.textSource !== "ocr" &&
        (d.textQuality as { ok?: boolean } | null)?.ok === false,
      createdAt: d.createdAt.toISOString(),
      analysis: d.status === "extracted" ? await analysisOf(scope, d.id, d.errorCode) : null,
    });
  }

  let profile: ProfileView | null = null;
  const latest = await latestProfile(scope, candidateId);
  if (latest) {
    // Stored data is re-validated on read; a row that no longer fits the schema isn't shown.
    const parsed = CandidateProfileData.safeParse(latest.data);
    if (parsed.success) {
      profile = {
        id: latest.id,
        version: latest.version,
        origin: latest.origin,
        reviewed:
          latest.reviewedBy && latest.reviewedAt
            ? { by: latest.reviewedBy, at: latest.reviewedAt.toISOString() }
            : null,
        data: parsed.data,
        createdAt: latest.createdAt.toISOString(),
        people: await peopleFor(scope, [latest.reviewedBy, ...addedBy(parsed.data)]),
      };
    }
  }

  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    location: row.location,
    links: row.links,
    source: row.source,
    availability: row.availability,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    applications,
    documents,
    profile,
  };
}

/** Where AI parsing of an extracted CV stands (Req 8.4). */
async function analysisOf(
  scope: Scope,
  documentId: string,
  errorCode: string | null,
): Promise<NonNullable<DocumentView["analysis"]>> {
  if (await hasAiProfileForDocument(scope, documentId)) return { state: "done", code: null };
  const run = await latestWorkflowRunFor(scope, "cv.parse", "documentId", documentId);
  if (run?.status === "queued" || run?.status === "running")
    return { state: "running", code: null };
  if (run?.status === "failed") return { state: "failed", code: run.errorCode };
  if (run?.status === "succeeded") return { state: "done", code: null };
  if (errorCode === "ai_budget_exceeded" || errorCode === "ai_busy")
    return { state: "refused", code: errorCode };
  return { state: "waiting", code: null };
}

/** User IDs of every "added by a person" fact. */
export function addedBy(data: CandidateProfileData): string[] {
  const ids: string[] = [];
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!v || typeof v !== "object") return;
    const o = v as { source?: { kind?: string; by?: string } };
    if (o.source?.kind === "added" && o.source.by) ids.push(o.source.by);
    Object.values(v).forEach(visit);
  };
  visit(data);
  return ids;
}

/** Display names of these users (members of the workspace; others are "Former member"). */
async function peopleFor(scope: Scope, ids: (string | null)[]): Promise<Record<string, string>> {
  const wanted = new Set(ids.filter((id): id is string => Boolean(id)));
  if (wanted.size === 0) return {};
  const names = new Map(
    (await listMembers(scope)).map((m) => [m.userId, m.displayName ?? m.email]),
  );
  return Object.fromEntries([...wanted].map((id) => [id, names.get(id) ?? "Former member"]));
}

/** Add a candidate, optionally applying them to a role in the same transaction (Req 6.2). */
export async function createCandidate(
  scope: Scope,
  role: Role,
  input: CreateCandidateInput,
): Promise<CandidateDetailView> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const { roleId, ...fields } = input;
  if (roleId) {
    const visible = await visibleRoleIds(scope, role);
    if (!(await getRole(scope, roleId, visible))) throw errors.notFound("Role");
  }
  const row = await insertCandidate(scope, { ...fields, createdBy: userId });
  await recordAudit(scope, {
    action: "candidate.created",
    resourceType: "candidate",
    resourceId: row.id,
    metadata: { withApplication: Boolean(roleId) },
  });
  if (roleId) await startApplication(scope, { candidateId: row.id, roleId });
  return getCandidateDetail(scope, role, row.id);
}

export async function updateCandidateDetails(
  scope: Scope,
  role: Role,
  candidateId: string,
  input: UpdateCandidateInput,
): Promise<CandidateDetailView> {
  await requireVisibleCandidate(scope, role, candidateId);
  const row = await updateCandidate(scope, candidateId, input);
  if (!row) throw errors.notFound("Candidate");
  await recordAudit(scope, {
    action: "candidate.updated",
    resourceType: "candidate",
    resourceId: candidateId,
    // Field names only: never names, emails or other personal data (Req 6.2).
    metadata: { fields: Object.keys(input).sort() },
  });
  return getCandidateDetail(scope, role, candidateId);
}

/**
 * Delete a candidate (Req 6.4). Rows cascade through the composite FKs in this transaction, and
 * the `candidate.files.delete` job is enqueued in the same transaction: the worker deletes the
 * candidate's whole storage folder (so a CV uploaded moments before is included) and retries
 * until storage answers. A rollback keeps both the rows and the files.
 */
export async function removeCandidate(
  scope: Scope,
  role: Role,
  candidateId: string,
): Promise<void> {
  await requireVisibleCandidate(scope, role, candidateId);
  const documents = (await documentKeysForCandidate(scope, candidateId)).length;
  // Parse runs aren't linked by FK, and their checkpoints can hold CV text: delete them too
  // (deletion cascade, spec.md §8). Ledger rows stay, with the run link cleared.
  const documentIds = (await listDocuments(scope, candidateId)).map((d) => d.id);
  await deleteWorkflowRunsForInput(scope, "documentId", documentIds);
  // Prep and CV-analysis runs (spec 05 Req 12.3) carry `applicationId`; their checkpoints hold CV
  // facts and question text. Deleted here, before the interviews and plans cascade.
  const { applicationIds } = await planRefsForCandidate(scope, candidateId);
  await deleteWorkflowRunsForInput(scope, "applicationId", applicationIds);
  // Spec 06 Req 28.4: live copilot runs carry `sessionId` (normally deleted when the session
  // ends; one left behind would keep transcript context). Sessions and their rows cascade.
  await deleteWorkflowRunsForInput(
    scope,
    "sessionId",
    await listSessionIdsForApplications(scope, applicationIds),
  );
  if (!(await deleteCandidate(scope, candidateId))) throw errors.notFound("Candidate");
  await recordAudit(scope, {
    action: "candidate.deleted",
    resourceType: "candidate",
    resourceId: candidateId,
    metadata: { documents },
  });
  await enqueue(scope, JOBS.candidateFilesDelete, {
    workspaceId: scope.ctx.workspaceId,
    candidateId,
  });
}
