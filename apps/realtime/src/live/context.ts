import { aiWritingLanguage, detectLanguage } from "@ii/shared";
import {
  getApplication,
  getCandidate,
  getCurrentPlan,
  getInterview,
  getPersona,
  getProfile,
  getRole,
  latestProfile,
  listCompetencies,
  listCoverageEvents,
  listCoverageOverrides,
  listRequirements,
  listSegments,
  listSpeakers,
  listSuggestions,
  type InterviewSession,
  type Scope,
  type TranscriptSegment,
} from "@ii/database";
import { coverageState, type ContextPack, type PackFact, type PackSegment } from "@ii/ai";
import type { SpeakerRole } from "@ii/validation";

/**
 * `load_context` (spec 06 design "Graph"): indexed reads under the session's workspace. The
 * static parts (role, requirements, competencies, CV facts, plan) change rarely, so they're read
 * once per session and cached by the hub; the dynamic parts (segments, coverage, shown
 * questions, summary) are read per turn.
 */

export type StaticContext = {
  roleId: string;
  roleTitle: string;
  /** ADR-029: the role's interview language. */
  language: string;
  roleSummary: string;
  requirements: ContextPack["requirements"];
  competencies: ContextPack["competencies"];
  facts: PackFact[];
  plan: ContextPack["plan"];
  /** Practice: the persona (D17). Never a real candidate. */
  persona: {
    name: string;
    seniority: string;
    background: string;
    strengths: string[];
    gaps: string[];
    scriptedAnswers: string[];
  } | null;
  candidateName: string;
  /** Interview only: the planned length, for the two-thirds reminder (Req 16.6). */
  plannedDurationMin: number | null;
};

type Fact = { id: string; text: string };

/** Every `ProfileFact` in a CV profile, in reading order. */
export function profileFacts(data: unknown): PackFact[] {
  const out: PackFact[] = [];
  const add = (f: unknown) => {
    const x = f as Fact | undefined;
    if (x && typeof x.id === "string" && typeof x.text === "string" && x.text.trim())
      out.push({ id: x.id, text: x.text });
  };
  const d = (data ?? {}) as Record<string, unknown>;
  add(d.headline);
  add(d.summary);
  for (const s of (d.skills as unknown[]) ?? []) add(s);
  for (const e of (d.experience as Record<string, unknown>[]) ?? []) {
    add(e.title);
    add(e.company);
    for (const p of (e.points as unknown[]) ?? []) add(p);
  }
  for (const e of (d.education as Record<string, unknown>[]) ?? []) {
    add(e.institution);
    add(e.qualification);
  }
  for (const c of (d.claims as unknown[]) ?? []) add(c);
  return out.slice(0, 80);
}

export async function loadStaticContext(
  scope: Scope,
  session: InterviewSession,
): Promise<StaticContext | null> {
  if (session.kind === "practice") {
    const role = session.practiceRoleId ? await getRole(scope, session.practiceRoleId) : null;
    const persona = session.practicePersonaId
      ? await getPersona(scope, session.practicePersonaId)
      : null;
    if (!role || !persona) return null;
    const reqs = await listRequirements(scope, role.id);
    const comps = session.practiceRubricVersionId
      ? await listCompetencies(scope, [session.practiceRubricVersionId])
      : [];
    return {
      roleId: role.id,
      roleTitle: role.title,
      language: role.interviewLanguage,
      roleSummary: role.description,
      requirements: reqs.map((r) => ({ id: r.id, text: r.text, must: r.priority === "must" })),
      competencies: comps.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description ?? undefined,
      })),
      facts: profileFacts(persona.profile),
      plan: [],
      persona: {
        name: persona.name,
        seniority: persona.seniority,
        background: persona.background,
        strengths: persona.strengths,
        gaps: persona.gaps,
        scriptedAnswers: persona.scriptedAnswers,
      },
      candidateName: persona.name,
      plannedDurationMin: null,
    };
  }
  if (!session.interviewId) return null;
  const interview = await getInterview(scope, session.interviewId, { kind: "all" });
  if (!interview) return null;
  const application = await getApplication(scope, interview.applicationId);
  if (!application) return null;
  const role = await getRole(scope, application.jobRoleId);
  if (!role) return null;
  const reqs = await listRequirements(scope, role.id);
  const comps = await listCompetencies(scope, [interview.rubricVersionId]);
  const candidate = await getCandidate(scope, application.candidateId);
  const current = await getCurrentPlan(scope, interview.id);
  const profile = current?.plan.profileId
    ? await getProfile(scope, current.plan.profileId)
    : await latestProfile(scope, application.candidateId);
  return {
    roleId: role.id,
    roleTitle: role.title,
    language: role.interviewLanguage,
    roleSummary: role.description,
    requirements: reqs.map((r) => ({ id: r.id, text: r.text, must: r.priority === "must" })),
    competencies: comps.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description ?? undefined,
    })),
    facts: profileFacts(profile?.data),
    plan: (current?.items ?? [])
      .filter((i) => !i.deletedAt)
      .map((i) => ({
        id: i.id,
        question: i.question,
        status: "open" as const,
        pinned: i.pinned,
        keyPoints: i.keyPoints,
        sources: i.sources,
      })),
    persona: null,
    candidateName: candidate?.fullName ?? "the candidate",
    plannedDurationMin: interview.plannedDurationMin,
  };
}

/** Who a segment's speaker is (D29 for in person; channels for video calls and practice). */
export function speakerRole(
  seg: Pick<TranscriptSegment, "channel" | "speaker">,
  map: ReadonlyMap<string, SpeakerRole>,
): SpeakerRole {
  const assigned = map.get(seg.speaker);
  if (assigned) return assigned;
  // A line the interviewer labelled (in person, or a correction).
  if (seg.speaker === "candidate") return "candidate";
  if (seg.speaker === "other") return "other";
  if (seg.channel === "synthetic" || seg.channel === "system") return "candidate";
  if (seg.channel === "mic")
    return seg.speaker === "mic" || seg.speaker === "interviewer" ? "interviewer" : "other";
  return "other";
}

export async function loadPack(
  scope: Scope,
  session: InterviewSession,
  stat: StaticContext,
  turnSegmentIds: string[],
): Promise<ContextPack> {
  const [segments, speakers, events, overrides, suggestions] = [
    await listSegments(scope, session.id),
    await listSpeakers(scope, session.id),
    await listCoverageEvents(scope, session.id),
    await listCoverageOverrides(scope, session.id),
    await listSuggestions(scope, session.id),
  ];
  const map = new Map(speakers.map((s) => [s.speaker, s.role]));
  const asked = new Set(
    suggestions.filter((s) => s.status === "asked" && s.planItemId).map((s) => s.planItemId!),
  );
  const dismissed = new Set(
    suggestions.filter((s) => s.status === "dismissed" && s.planItemId).map((s) => s.planItemId!),
  );
  const packSegments: PackSegment[] = segments
    .filter((s) => s.text !== null)
    .map((s) => ({
      id: s.id,
      speaker: speakerRole(s, map),
      startMs: s.startMs,
      endMs: s.endMs,
      text: s.text!,
    }));
  const targets = [
    ...stat.requirements.map((r) => ({ type: "requirement" as const, id: r.id, must: r.must })),
    ...stat.competencies.map((c) => ({ type: "competency" as const, id: c.id, must: false })),
  ];
  return {
    roleTitle: stat.roleTitle,
    // The language actually spoken in the latest part of the conversation; the role's setting
    // until there's enough to tell (ADR-029: work in the speaking language). The last turn
    // decides first, so a switch of language mid-interview is followed at once; a longer window
    // when the last turn is too short to tell. D37: an Arabic interview gets English suggestions.
    language: aiWritingLanguage(
      [2, 4, 12]
        .map((n) =>
          detectLanguage(
            packSegments
              .slice(-n)
              .map((s) => s.text)
              .join(" "),
          ),
        )
        .find((l) => l !== null) ?? stat.language,
    ),
    requirements: stat.requirements,
    competencies: stat.competencies,
    facts: stat.facts,
    plan: stat.plan.map((p) => ({
      ...p,
      status: asked.has(p.id)
        ? ("asked" as const)
        : dismissed.has(p.id)
          ? ("dismissed" as const)
          : ("open" as const),
    })),
    segments: packSegments,
    summary: session.rollingSummary,
    coverage: coverageState(
      targets,
      events.map((e) => ({ targetId: e.targetId, level: e.level })),
      overrides.map((o) => ({ targetId: o.targetId, state: o.state })),
    ),
    shown: suggestions.map((s) => s.question),
    shownPlanItemIds: suggestions
      .filter((s) => s.planItemId && s.status !== "dismissed")
      .map((s) => s.planItemId!),
    shownFollowUpSegments: suggestions
      .filter(
        (s) => (s.type === "follow_up" || s.type === "consistency") && s.status !== "dismissed",
      )
      .flatMap((s) => s.sources.flatMap((x) => (x.kind === "transcript" ? x.segmentIds : []))),
    shownGapTargets: suggestions
      .filter((s) => s.type === "cover_gap" && s.status !== "dismissed")
      .flatMap((s) => s.targets),
    rules: [],
    turnSegmentIds,
  };
}
