import {
  insertDocument,
  insertProfile,
  insertWorkflowRun,
  putCheckpoint,
  putWrites,
  updateDocument,
  withWorkspace,
  type Database,
} from "@ii/database";
import { CV_MIME } from "@ii/shared";
import { buildKey } from "@ii/storage";
import * as candidatesRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import * as interviewsRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/route";
import * as requirementsRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/requirements/route";
import * as publishRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/publish/route";
import * as versionRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/[versionId]/route";
import * as versionsRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/[roleId]/rubric/versions/route";
import * as rolesRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import { call, type Member, type WorkspaceFixture } from "./helpers";

/** Spec 05 web fixtures: a role with a published rubric, a candidate with a parsed CV. */

export const anchors = {
  below: "Can't describe it",
  partially_meets: "Basics only",
  meets: "Explains the trade-offs",
  exceeds: "Compares approaches",
};

export const CV_TEXT = [
  "Ada Example",
  "Backend Engineer at Northwind Logistics.",
  "Led the migration of the order service to PostgreSQL 16 in 2023.",
  "Mentored four junior engineers.",
].join("\n");

const span = (quote: string) => {
  const charStart = CV_TEXT.indexOf(quote);
  return { kind: "cv" as const, charStart, charEnd: charStart + quote.length, quote };
};

export const CLAIM_FACT_ID = "f_claim000001";
export const PROFILE_DATA = {
  skills: [{ id: "f_skill000001", text: "PostgreSQL", source: span("PostgreSQL 16") }],
  experience: [],
  education: [],
  claims: [
    {
      id: CLAIM_FACT_ID,
      text: "Led the migration of the order service to PostgreSQL 16",
      source: span("Led the migration of the order service to PostgreSQL 16 in 2023."),
    },
  ],
};

export type RoleSetup = {
  roleId: string;
  mustId: string;
  niceId: string;
  versionId: string;
  competencyId: string;
};

/** A role with a must-have and a nice-to-have requirement and a published rubric version. */
export async function makeRole(
  W: WorkspaceFixture,
  opts: { hiringManagerIds?: string[]; publish?: boolean; title?: string } = {},
): Promise<RoleSetup> {
  const as = W.members.owner;
  const ws = { workspaceId: W.id };
  const roleId = (
    await call(rolesRoute.POST, {
      as,
      method: "POST",
      params: ws,
      body: {
        title: opts.title ?? "Backend Engineer",
        status: "open",
        hiringManagerIds: opts.hiringManagerIds ?? [],
      },
    })
  ).body.role.id as string;
  const params = { ...ws, roleId };
  const reqs = (
    await call(requirementsRoute.PUT, {
      as,
      method: "PUT",
      params,
      body: {
        requirements: [
          { text: "PostgreSQL schema design", priority: "must" },
          { text: "Mentoring", priority: "nice" },
        ],
      },
    })
  ).body.requirements as { id: string }[];
  const versionId = (await call(versionsRoute.POST, { as, method: "POST", params })).body.rubric
    .latest.id as string;
  const saved = await call(versionRoute.PUT, {
    as,
    method: "PUT",
    params: { ...params, versionId },
    body: { competencies: [{ name: "Database design", anchors }] },
  });
  const competencyId = saved.body.rubric.latest.competencies[0].id as string;
  if (opts.publish !== false) {
    await call(publishRoute.POST, { as, method: "POST", params: { ...params, versionId } });
  }
  return { roleId, mustId: reqs[0]!.id, niceId: reqs[1]!.id, versionId, competencyId };
}

/** A candidate applied to the role; with `cv`, an extracted CV and a profile citing it. */
export async function makeCandidate(
  db: Database,
  W: WorkspaceFixture,
  roleId: string,
  opts: { cv?: boolean; name?: string } = {},
): Promise<{ candidateId: string; applicationId: string; profileId: string | null }> {
  const res = await call(candidatesRoute.POST, {
    as: W.members.owner,
    method: "POST",
    params: { workspaceId: W.id },
    body: { fullName: opts.name ?? "Ada Example", roleId },
  });
  const candidateId = res.body.candidate.id as string;
  const applicationId = res.body.candidate.applications[0].id as string;
  if (opts.cv === false) return { candidateId, applicationId, profileId: null };
  const profileId = await withWorkspace(
    db,
    { workspaceId: W.id, userId: W.members.owner.userId },
    async (s) => {
      const doc = await insertDocument(s, {
        candidateId,
        storageKey: buildKey(W.id, "candidates", candidateId, "documents", "fixture"),
        mime: CV_MIME.pdf,
        sizeBytes: 10,
        sha256: "0".repeat(64),
        originalName: "cv.pdf",
        uploadedBy: W.members.owner.userId,
      });
      await updateDocument(s, doc.id, { status: "extracted", extractedText: CV_TEXT });
      return (
        await insertProfile(s, {
          candidateId,
          documentId: doc.id,
          origin: "ai",
          data: PROFILE_DATA,
        })
      ).id;
    },
  );
  return { candidateId, applicationId, profileId };
}

export function scheduleBody(applicationId: string, interviewerIds: string[], extra = {}) {
  return {
    applicationId,
    roundType: "technical",
    scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
    interviewerIds,
    ...extra,
  };
}

export async function scheduleAs(
  as: Member,
  W: WorkspaceFixture,
  applicationId: string,
  interviewerIds: string[],
  extra = {},
) {
  return call(interviewsRoute.POST, {
    as,
    method: "POST",
    params: { workspaceId: W.id },
    body: scheduleBody(applicationId, interviewerIds, extra),
  });
}

/** A failed prep run with a kept checkpoint and write (failed runs keep them for resume). */
export async function insertFailedPrepRun(
  db: Database,
  workspaceId: string,
  inputRef: Record<string, unknown>,
  type = "interview.prep",
): Promise<string> {
  return withWorkspace(db, { workspaceId, userId: null }, async (s) => {
    const run = await insertWorkflowRun(s, {
      type,
      idempotencyKey: `test:${crypto.randomUUID()}`,
      inputRef,
      budgetUsd: 0.3,
      reservedCostUsd: 0,
      status: "failed",
    });
    await putCheckpoint(s, {
      threadId: run.id,
      checkpointNs: "",
      checkpointId: "0001",
      parentCheckpointId: null,
      checkpointType: "json",
      checkpoint: Buffer.from("{}"),
      metadataType: "json",
      metadata: Buffer.from("{}"),
    });
    await putWrites(
      s,
      [
        {
          threadId: run.id,
          checkpointNs: "",
          checkpointId: "0001",
          taskId: "t1",
          idx: 0,
          channel: "items",
          valueType: "json",
          value: Buffer.from("1"),
          taskPath: "",
        },
      ],
      "keep-first",
    );
    return run.id;
  });
}
