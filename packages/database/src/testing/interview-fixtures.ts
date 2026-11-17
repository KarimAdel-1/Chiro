import { randomUUID } from "node:crypto";
import type { Database } from "../client";
import { withWorkspace, type Scope } from "../context";
import { upsertUser } from "../repositories/lookups";
import { insertMembership } from "../repositories/memberships";
import { insertWorkspace } from "../repositories/workspaces";
import { firstActiveStage, insertDefaultStages } from "../repositories/pipeline";
import { insertRole, replaceRequirements } from "../repositories/roles";
import {
  insertRubricVersion,
  replaceCompetencies,
  updateRubricVersion,
} from "../repositories/rubrics";
import {
  insertApplication,
  insertCandidate,
  insertDocument,
  insertInitialStageChange,
  insertProfile,
} from "../repositories/candidates";
import { insertDefaultRoundTypes } from "../repositories/round-types";
import { insertDefaultCaptureSettings } from "../repositories/capture";
import type { NewPlanItem } from "../repositories/plans";

/** Spec 05 integration fixtures: a workspace ready for scheduling interviews. Test-only. */

export const anchors = { below: "b", partially_meets: "p", meets: "m", exceeds: "e" };

export type InterviewWs = {
  tag: string;
  workspaceId: string;
  ownerId: string;
  interviewerId: string;
  interviewer2Id: string;
  managerId: string;
  roleId: string;
  otherRoleId: string;
  requirementId: string;
  versionId: string;
  competencyId: string;
  candidateId: string;
  applicationId: string;
  otherApplicationId: string;
  profileId: string;
};

export async function makeUser(db: Database, tag: string): Promise<string> {
  return upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
}

export async function inWs<T>(
  db: Database,
  ws: { workspaceId: string; ownerId: string },
  fn: (s: Scope) => Promise<T>,
): Promise<T> {
  return withWorkspace(db, { workspaceId: ws.workspaceId, userId: ws.ownerId }, fn);
}

/**
 * Members (owner, two interviewers, a hiring manager), default stages and round types, a role
 * with a must-have requirement and a published rubric version, a second role, one candidate with
 * a CV profile and an application to each role.
 */
export async function makeInterviewWorkspace(db: Database, tag: string): Promise<InterviewWs> {
  const ownerId = await makeUser(db, `${tag}-owner`);
  const interviewerId = await makeUser(db, `${tag}-int`);
  const interviewer2Id = await makeUser(db, `${tag}-int2`);
  const managerId = await makeUser(db, `${tag}-hm`);
  const workspaceId = randomUUID();
  return withWorkspace(db, { workspaceId, userId: ownerId }, async (s) => {
    await insertWorkspace(s, { name: `WS ${tag}`, slug: `ws-${tag}` });
    await insertMembership(s, { userId: ownerId, role: "owner" });
    await insertMembership(s, { userId: interviewerId, role: "interviewer" });
    await insertMembership(s, { userId: interviewer2Id, role: "interviewer" });
    await insertMembership(s, { userId: managerId, role: "hiring_manager" });
    await insertDefaultStages(s);
    await insertDefaultRoundTypes(s);
    await insertDefaultCaptureSettings(s);
    const role = await insertRole(s, { title: `Role ${tag}`, createdBy: ownerId });
    const other = await insertRole(s, { title: `Other ${tag}`, createdBy: ownerId });
    const [requirement] = await replaceRequirements(s, role.id, [
      { text: "TypeScript", priority: "must" },
    ]);
    const version = await insertRubricVersion(s, {
      roleId: role.id,
      createdBy: ownerId,
      origin: "manual",
    });
    const [competency] = await replaceCompetencies(s, version.id, [
      { name: "Design", description: "", indicators: [], anchors, defaultWeight: 1 },
    ]);
    await updateRubricVersion(s, version.id, { status: "published", publishedAt: new Date() });
    const cand = await insertCandidate(s, { fullName: `Cand ${tag}`, createdBy: ownerId });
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
    const otherAppl = await insertApplication(s, {
      candidateId: cand.id,
      roleId: other.id,
      stageId: stage!.id,
      createdBy: ownerId,
    });
    const doc = await insertDocument(s, {
      candidateId: cand.id,
      storageKey: `workspaces/${workspaceId}/candidates/${cand.id}/documents/x`,
      mime: "application/pdf",
      sizeBytes: 10,
      sha256: "0".repeat(64),
      originalName: "cv.pdf",
      uploadedBy: ownerId,
    });
    const profile = await insertProfile(s, {
      candidateId: cand.id,
      documentId: doc.id,
      origin: "seed",
      data: { skills: [] },
    });
    return {
      tag,
      workspaceId,
      ownerId,
      interviewerId,
      interviewer2Id,
      managerId,
      roleId: role.id,
      otherRoleId: other.id,
      requirementId: requirement!.id,
      versionId: version.id,
      competencyId: competency!.id,
      candidateId: cand.id,
      applicationId: appl.id,
      otherApplicationId: otherAppl.id,
      profileId: profile.id,
    };
  });
}

/** A minimal valid plan item targeting the workspace's requirement. */
export function planItem(ws: InterviewWs, question: string, extra: Partial<NewPlanItem> = {}) {
  return {
    origin: "human",
    kind: "technical",
    question,
    targetType: "requirement",
    targetId: ws.requirementId,
    sources: [{ kind: "requirement", requirementId: ws.requirementId }],
    // The real value comes from `normalise` in `@ii/ai/safety`; this package can't import it.
    normalisedText: question.toLowerCase().replace(/\s+/g, " ").trim(),
    ...extra,
  } satisfies NewPlanItem;
}
