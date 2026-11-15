import { createHash, randomUUID } from "node:crypto";
import {
  checkBlocklist,
  deriveGaps,
  emptyDropped,
  indexContext,
  prepareFacts,
  validatePlanDraft,
  type RawCoverage,
  type RawKeyPoint,
  type RawQuestion,
} from "@ii/ai";
import {
  addPlanItems,
  cancelInterview,
  getStage,
  insertDocument,
  insertInterview,
  insertPlan,
  insertProfile,
  latestProfile,
  listCompetencies,
  listInterviews,
  listRequirements,
  listRubricVersions,
  schema,
  updateDocument,
  updatePlan,
  type InterviewPlan,
  type Scope,
} from "@ii/database";
import { DEFAULT_ROUND_TYPES } from "@ii/shared";
import { makePdf } from "@ii/shared/testing/cv-fixtures";
import { buildKey, type Storage } from "@ii/storage";
import { CandidateProfileData, type ProfileFact, type SourceRef } from "@ii/validation";
import { and, desc, eq } from "drizzle-orm";
import {
  MAYA_CLAIMS,
  MAYA_COVERAGE,
  MAYA_CV_FILE,
  MAYA_CV_LINES,
  MAYA_FACTS,
  MAYA_QUESTIONS,
  SEED_INTERVIEWS,
  type SeedFact,
  type SeedSource,
} from "./interviews";

const DAY = 24 * 60 * 60 * 1000;

export type SeedInterviewsResult = {
  interviews: number;
  cancelled: number;
  plans: number;
  /** How the seeded CV was handled: a new file in storage, text only (no storage), or kept. */
  cv: "stored" | "text_only" | "existing" | "none";
};

/**
 * Seed the demo workspace's interviews (spec 05 task 12.1): scheduled interviews with the seed
 * owner (and on two of them the seeded interviewer) assigned, one cancelled, and one plan with
 * `origin = seed`. Idempotent: an application that already has an interview of the seeded round
 * is left as it is, and so is its plan. Runs after `seedRolesAndCandidates` in the same scope.
 *
 * The seeded plan is checked by the planner's own validator (`validatePlanDraft`) and the
 * blocklist before anything is written: a source that doesn't resolve, a quote that isn't in the
 * CV text or a text over its limit fails the seed instead of storing a broken citation.
 */
export async function seedInterviews(
  scope: Scope,
  people: { ownerId: string; recruiterId: string; interviewerId: string },
  opts: { storage: Storage | null; now?: Date },
): Promise<SeedInterviewsResult> {
  const now = opts.now ?? new Date();
  const result: SeedInterviewsResult = { interviews: 0, cancelled: 0, plans: 0, cv: "none" };
  const ws = scope.ctx.workspaceId;

  for (const s of SEED_INTERVIEWS) {
    const [row] = await scope.tx
      .select({ candidateId: schema.candidates.id, application: schema.applications })
      .from(schema.candidates)
      .innerJoin(
        schema.applications,
        and(
          eq(schema.applications.workspaceId, schema.candidates.workspaceId),
          eq(schema.applications.candidateId, schema.candidates.id),
        ),
      )
      .where(
        and(eq(schema.candidates.workspaceId, ws), eq(schema.candidates.email, s.candidateEmail)),
      )
      .orderBy(desc(schema.applications.createdAt))
      .limit(1);
    if (!row) throw new Error(`seed: no application for ${s.candidateEmail}`);
    const application = row.application;

    const existing = await listInterviews(
      scope,
      { kind: "all" },
      { applicationIds: [application.id], includeCancelled: true, limit: 50 },
    );
    if (existing.some((i) => i.roundType === s.roundType)) continue;

    // The same rules as scheduling (Req 2.2, 3.3): an active stage and a published rubric.
    const stage = await getStage(scope, application.stageId);
    if (stage?.kind !== "active")
      throw new Error(`seed: ${s.candidateEmail} isn't in an active stage`);
    const version = (await listRubricVersions(scope, application.jobRoleId)).find(
      (v) => v.status === "published",
    );
    if (!version) throw new Error(`seed: the role of ${s.candidateEmail} has no published rubric`);
    const round = DEFAULT_ROUND_TYPES.find((r) => r.key === s.roundType);
    if (!round) throw new Error(`seed: unknown round type ${s.roundType}`);

    const day = new Date(now.getTime() + s.inDays * DAY);
    const scheduledAt = new Date(
      Date.UTC(
        day.getUTCFullYear(),
        day.getUTCMonth(),
        day.getUTCDate(),
        s.hourUtc,
        s.minuteUtc ?? 0,
      ),
    );
    // Inserting locks the rubric version (trigger `interviews_lock_rubric`, Req 2.2).
    const interview = await insertInterview(scope, {
      applicationId: application.id,
      rubricVersionId: version.id,
      roundType: round.key,
      scheduledAt,
      plannedDurationMin: round.defaultDurationMin,
      note: s.note ?? null,
      createdBy: people.recruiterId,
      interviewerIds: s.interviewers.map((who) =>
        who === "owner" ? people.ownerId : people.interviewerId,
      ),
    });
    const plan = await insertPlan(scope, {
      interviewId: interview.id,
      applicationId: application.id,
    });
    result.interviews++;

    if (s.seededPlan) {
      const cv = await ensureSeededCv(scope, row.candidateId, people.recruiterId, opts.storage);
      result.cv = cv.outcome;
      await writeSeededPlan(scope, {
        plan,
        roleId: application.jobRoleId,
        rubricVersionId: version.id,
        profileId: cv.profileId,
        profile: cv.profile,
        cvText: cv.cvText,
        now,
      });
      result.plans++;
    }
    if (s.cancelled) {
      await cancelInterview(scope, interview.id);
      result.cancelled++;
    }
  }
  return result;
}

/* ---------------------------------------------------------------------------- the CV */

const CV_TEXT = MAYA_CV_LINES.join("\n");

function lineStart(line: number): number {
  let at = 0;
  for (let i = 0; i < line; i++) at += MAYA_CV_LINES[i]!.length + 1;
  return at;
}

/** A profile fact whose CV span is found in its own line of the seeded CV text. */
function located(f: SeedFact): ProfileFact {
  const quote = f.quote ?? f.text;
  const inLine = MAYA_CV_LINES[f.line]?.indexOf(quote) ?? -1;
  if (inLine < 0) throw new Error(`seed: "${quote}" isn't in CV line ${f.line}`);
  const charStart = lineStart(f.line) + inLine;
  return {
    id: f.id,
    text: f.text,
    source: { kind: "cv", charStart, charEnd: charStart + quote.length, quote },
  };
}

function seededProfile(): CandidateProfileData {
  const F = MAYA_FACTS;
  return CandidateProfileData.parse({
    headline: located(F.headline),
    summary: located(F.summary),
    skills: F.skills.map(located),
    experience: [
      {
        id: "e_maya_lumen",
        company: located(F.lumen.company),
        title: located(F.lumen.title),
        start: "2022",
        end: "present",
        points: [located(F.lumen.migration), located(F.lumen.a11y)],
      },
      {
        id: "e_maya_parcelly",
        company: located(F.parcelly.company),
        title: located(F.parcelly.title),
        start: "2019",
        end: "2022",
        points: [located(F.parcelly.tracking), located(F.parcelly.visual)],
      },
    ],
    education: [],
    claims: [located(F.claims.migration), located(F.claims.tracking), located(F.claims.a11y)],
  });
}

/**
 * The seeded candidate's CV: a synthetic PDF with extracted text (written to object storage when
 * it's configured) and a `seed` profile whose facts point at spans of that text. Kept if the
 * candidate already has it.
 */
async function ensureSeededCv(
  scope: Scope,
  candidateId: string,
  uploadedBy: string,
  storage: Storage | null,
): Promise<{
  profileId: string;
  profile: CandidateProfileData;
  cvText: string;
  outcome: SeedInterviewsResult["cv"];
}> {
  const ws = scope.ctx.workspaceId;
  const [doc] = await scope.tx
    .select()
    .from(schema.candidateDocuments)
    .where(
      and(
        eq(schema.candidateDocuments.workspaceId, ws),
        eq(schema.candidateDocuments.candidateId, candidateId),
        eq(schema.candidateDocuments.originalName, MAYA_CV_FILE),
      ),
    );
  const latest = await latestProfile(scope, candidateId);
  if (doc?.extractedText && latest && latest.documentId === doc.id) {
    const parsed = CandidateProfileData.safeParse(latest.data);
    if (parsed.success) {
      return {
        profileId: latest.id,
        profile: parsed.data,
        cvText: doc.extractedText,
        outcome: "existing",
      };
    }
  }

  let documentId = doc?.id;
  let outcome: SeedInterviewsResult["cv"] = "existing";
  if (!documentId) {
    const bytes = makePdf([...MAYA_CV_LINES]);
    documentId = randomUUID();
    const key = buildKey(ws, "candidates", candidateId, "documents", documentId);
    if (storage) {
      await storage.putObject(
        { workspaceId: ws },
        { key, body: bytes, contentType: "application/pdf" },
      );
    }
    await insertDocument(scope, {
      id: documentId,
      candidateId,
      storageKey: key,
      mime: "application/pdf",
      sizeBytes: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      originalName: MAYA_CV_FILE,
      uploadedBy,
    });
    outcome = storage ? "stored" : "text_only";
  }
  await updateDocument(scope, documentId, { status: "extracted", extractedText: CV_TEXT });
  const profile = seededProfile();
  const row = await insertProfile(scope, {
    candidateId,
    documentId,
    origin: "seed",
    data: profile as Record<string, unknown>,
  });
  return { profileId: row.id, profile, cvText: CV_TEXT, outcome };
}

/* ---------------------------------------------------------------------------- the plan */

async function writeSeededPlan(
  scope: Scope,
  input: {
    plan: InterviewPlan;
    roleId: string;
    rubricVersionId: string;
    profileId: string;
    profile: CandidateProfileData;
    cvText: string;
    now: Date;
  },
): Promise<void> {
  const requirements = (await listRequirements(scope, input.roleId)).map((r) => ({
    id: r.id,
    text: r.text,
    priority: r.priority,
  }));
  const competencies = (await listCompetencies(scope, [input.rubricVersionId])).map((c) => ({
    id: c.id,
    name: c.name,
    anchors: c.anchors,
  }));
  const reqByText = new Map(requirements.map((r) => [r.text, r.id]));
  const compByName = new Map(competencies.map((c) => [c.name, c.id]));
  const requirementId = (text: string) => {
    const id = reqByText.get(text);
    if (!id) throw new Error(`seed: the role has no requirement "${text}"`);
    return id;
  };
  const competencyId = (name: string) => {
    const id = compByName.get(name);
    if (!id) throw new Error(`seed: the rubric has no competency "${name}"`);
    return id;
  };
  const facts = new Map(
    [
      ...(input.profile.headline ? [input.profile.headline] : []),
      ...(input.profile.summary ? [input.profile.summary] : []),
      ...input.profile.skills,
      ...input.profile.experience.flatMap((e) => [e.company, e.title, ...e.points]),
      ...input.profile.claims,
    ].map((f) => [f.id, f]),
  );
  const source = (s: SeedSource): SourceRef => {
    if ("cv" in s) {
      const fact = facts.get(s.cv);
      if (!fact) throw new Error(`seed: no profile fact ${s.cv}`);
      return { kind: "cv", factId: fact.id, quote: s.quote ?? fact.text };
    }
    if ("requirement" in s)
      return { kind: "requirement", requirementId: requirementId(s.requirement) };
    return {
      kind: "competency",
      competencyId: competencyId(s.competency),
      ...(s.anchor ? { anchorLevel: s.anchor } : {}),
    };
  };

  // Every requirement gets an entry: the written ones, and `none` for the rest (Req 5.2).
  const written = new Map(MAYA_COVERAGE.map((c) => [c.requirement, c]));
  const coverage: RawCoverage[] = requirements.map((r) => {
    const c = written.get(r.text);
    return c
      ? { requirementId: r.id, level: c.level, note: c.note, sources: c.cv.map(source) }
      : { requirementId: r.id, level: "none", note: "", sources: [] };
  });
  const questions: (RawQuestion & { keyPoints: RawKeyPoint[] })[] = MAYA_QUESTIONS.map((q) => ({
    question: q.question,
    why: q.why,
    kind: q.kind,
    ...("requirement" in q.target
      ? { targetType: "requirement" as const, targetId: requirementId(q.target.requirement) }
      : { targetType: "competency" as const, targetId: competencyId(q.target.competency) }),
    priority: q.priority,
    sources: q.sources.map(source),
    keyPoints: q.keyPoints.map((k) => ({ text: k.text, sources: k.sources.map(source) })),
  }));

  const idx = indexContext({
    requirements,
    competencies,
    facts: prepareFacts(input.profile).facts,
    cvText: input.cvText,
    earlierPlanItemIds: [],
  });
  const checked = validatePlanDraft({ coverage, claims: MAYA_CLAIMS, questions }, idx, {
    questionCount: input.plan.questionCount,
    mixTechnicalPct: input.plan.mixTechnicalPct,
  });
  const { draft } = checked;
  const dropped = Object.entries(checked.dropped).filter(([, n]) => n > 0);
  const incomplete =
    dropped.length > 0 ||
    draft.coverage.length !== requirements.length ||
    draft.claims.length !== MAYA_CLAIMS.length ||
    draft.questions.length !== MAYA_QUESTIONS.length ||
    checked.keyPointsUnavailable > 0;
  if (incomplete) {
    throw new Error(
      `seed: the seeded plan doesn't pass the planner's validator (${dropped.map(([c, n]) => `${c} ${n}`).join(", ") || "items missing"})`,
    );
  }
  // Hand-written text passes the same deterministic screen as model text (Req 6.1).
  const screened = [
    ...draft.questions.flatMap((q) => [
      checkBlocklist(q.question, "question"),
      checkBlocklist(q.why, "question"),
      ...q.keyPoints.map((k) => checkBlocklist(k.text, "report")),
    ]),
    ...draft.claims.map((c) => checkBlocklist(c.reason, "report")),
    ...draft.coverage.map((c) => checkBlocklist(c.note, "report")),
  ];
  if (screened.some((r) => r.blocked)) throw new Error("seed: a seeded text is blocked");

  await updatePlan(scope, input.plan.id, {
    coverage: draft.coverage,
    claims: draft.claims,
    gaps: deriveGaps(draft.coverage, idx),
    carryOver: [],
    profileId: input.profileId,
    generation: {
      origin: "seed",
      mode: "generate",
      agents: [],
      policyVersion: null,
      dropped: emptyDropped(),
      mixOff: checked.mixOff,
    },
    generatedAt: input.now,
  });
  await addPlanItems(
    scope,
    input.plan.id,
    draft.questions.map((q) => ({
      origin: "seed" as const,
      kind: q.kind,
      question: q.question,
      why: q.why,
      keyPoints: q.keyPoints,
      targetType: q.targetType,
      targetId: q.targetId,
      sources: q.sources,
      priority: q.priority,
      normalisedText: q.normalisedText,
    })),
  );
}
