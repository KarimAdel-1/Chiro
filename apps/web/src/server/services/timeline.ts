import "server-only";
import {
  getCandidate,
  listApplicationsForCandidate,
  listDocuments,
  listMembers,
  listNotes,
  listProfileVersions,
  listStageChanges,
  listStages,
  type Scope,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { TimelineEventView } from "@/lib/views/candidates";
import { visibleRoleIds } from "./visibility";

/**
 * Candidate timeline (Req 11.1), newest first. Hiring managers see only events of applications
 * on their roles, plus candidate-level events (added, CV uploads, profile reviews).
 */
export async function getCandidateTimeline(
  scope: Scope,
  role: Role,
  candidateId: string,
): Promise<TimelineEventView[]> {
  const visible = await visibleRoleIds(scope, role);
  const candidate = await getCandidate(scope, candidateId, visible);
  if (!candidate) throw errors.notFound("Candidate");

  const applications = await listApplicationsForCandidate(scope, candidateId, visible);
  const appIds = applications.map((a) => a.id);
  const roleTitle = new Map(applications.map((a) => [a.id, a.roleTitle]));
  const stageLabel = new Map(
    (await listStages(scope, { includeArchived: true })).map((s) => [s.id, s.label]),
  );
  const people = new Map(
    (await listMembers(scope)).map((m) => [m.userId, m.displayName ?? m.email]),
  );
  const who = (id: string | null) => (id ? (people.get(id) ?? "Former member") : "System");

  const events: TimelineEventView[] = [
    {
      id: `candidate:${candidate.id}`,
      kind: "candidate_added",
      at: candidate.createdAt.toISOString(),
      by: who(candidate.createdBy),
    },
  ];

  for (const change of await listStageChanges(scope, appIds)) {
    const base = {
      id: `stage:${change.id}`,
      at: change.createdAt.toISOString(),
      by: who(change.changedBy),
      applicationId: change.applicationId,
      stageId: change.toStageId,
      roleTitle: roleTitle.get(change.applicationId) ?? "",
    };
    events.push(
      change.fromStageId === null
        ? {
            ...base,
            kind: "application_created",
            stageLabel: stageLabel.get(change.toStageId) ?? "",
          }
        : {
            ...base,
            kind: "stage_changed",
            fromLabel: stageLabel.get(change.fromStageId) ?? "",
            toLabel: stageLabel.get(change.toStageId) ?? "",
            note: change.note,
          },
    );
  }

  for (const doc of await listDocuments(scope, candidateId)) {
    events.push({
      id: `document:${doc.id}`,
      kind: "document_uploaded",
      at: doc.createdAt.toISOString(),
      by: who(doc.uploadedBy),
      fileName: doc.originalName,
    });
  }

  for (const p of await listProfileVersions(scope, candidateId)) {
    if (!p.reviewedAt) continue;
    events.push({
      id: `profile:${p.id}`,
      kind: "profile_reviewed",
      at: p.reviewedAt.toISOString(),
      by: who(p.reviewedBy),
      version: p.version,
    });
  }

  for (const note of await listNotes(scope, appIds)) {
    events.push({
      id: `note:${note.id}`,
      kind: "note",
      at: note.createdAt.toISOString(),
      by: who(note.authorId),
      roleTitle: roleTitle.get(note.applicationId) ?? "",
      body: note.body,
    });
  }

  // Newest first. Rows written in one transaction share its timestamp (e.g. a candidate added
  // with an application), so ties fall back to the order things logically happen in.
  return events.sort(
    (a, b) => b.at.localeCompare(a.at) || RANK[b.kind] - RANK[a.kind] || a.id.localeCompare(b.id),
  );
}

const RANK: Record<TimelineEventView["kind"], number> = {
  candidate_added: 0,
  application_created: 1,
  document_uploaded: 2,
  profile_reviewed: 3,
  stage_changed: 4,
  note: 5,
};
