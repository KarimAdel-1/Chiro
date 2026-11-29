import { aiWritingLanguage, detectLanguage } from "@ii/shared";
import {
  getApplication,
  getEffectivePolicy,
  getInterview,
  getPersona,
  getPlanForInterview,
  getRole,
  getSession,
  insertAssessment,
  latestProfile,
  listCompetencies,
  listKbChunks,
  listPlanItems,
  listQuestionBankAnswers,
  listSegments,
  listSessionEvents,
  listSpeakers,
  listSuggestions,
  loadPolicyRoleFacts,
  recordAudit,
  type NewAnswerEvaluation,
  type NewCvCheck,
  type NewPolicyCheck,
  type NewRating,
  type ScoreValues,
} from "@ii/database";
import { computeScore, knockOutFlags, RATING_LABELS, SCORE_FORMULA_VERSION } from "@ii/shared";
import {
  CandidateProfileData,
  type CriticIssue,
  type EffectivePolicy,
  type Evidence,
  type ReportItem,
  type ReportSections,
} from "@ii/validation";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { isAiError } from "../errors";
import type { AgentExecutor } from "../runtime/executor";
import { WorkflowError } from "../runtime/nodes";
import type { WorkflowDefinition, WorkflowRuntime } from "../runtime/runner";
import type { SafetyCheckContext } from "../safety/classifier";
import {
  answerEvaluatorAgent,
  communicationAssessorAgent,
  competenciesAssessorAgent,
  criticAgent,
  cvConsistencyAgent,
  exchangesAgent,
  languageAssessorAgent,
  policyAgent,
  reportWriterAgent,
  type CompetenciesOutput,
  type CriticOutput,
  type CvOutput,
  type EvaluatorOutput,
  type ExchangesOutput,
  type PolicyOutput,
  type RatingOutput,
  type WriterInput,
  type WriterOutput,
} from "./assessment-agents";
import {
  chooseKeyPoints,
  exchangeLines,
  exchangePairs,
  locateInFact,
  locateInSegments,
  pairQuestions,
  policyResult,
  profileFactList,
  ratingTargets,
  renderTranscript,
  roleOf,
  transcriptLimitations,
  type CoreFact,
  type CoreSegment,
  type KeyPointChoice,
  type KeyPointOption,
  type QaPair,
  type RatingTarget,
  type SpeakerRole,
} from "./assessment-core";
import { prepareFacts, type SafetyChecker } from "./interview-prep-validate";
import { WORKFLOW_SPECS } from "./specs";

/**
 * `assessment.analyse` (spec 03 design "Workflow"): one finished session → one assessment.
 *
 *   load (code)     the session, its transcript and speakers, the interview and application (or
 *                   the practice persona), rubric, effective policy, CV facts, key points
 *   analyse         answer evaluator in batches of 6 (D4), then CV consistency, one assessor per
 *                   competency or required language, and the policy agent, at most 4 at once;
 *                   every quote located in the transcript or CV (Req 13.1); a failed agent
 *                   degrades its items to "Not assessed: analysis failed" (Req 4.5); draft score
 *   report          report writer → critic → one repair → critic; the fairness guard (blocklist
 *                   and classifier, fails closed) on every model sentence; blocked text removed
 *   store (code)    one transaction: the new assessment supersedes the session's earlier one
 *
 * Checkpointed after each node, so a retry resumes where the last run stopped.
 */

const TRANSCRIPT_CHARS = 48_000;
const EVALUATOR_BATCH = 6;
const CV_CLAIMS = 20;
const FAILED = "Not assessed: analysis failed";

type Criterion = { id: string; kind: "must_have" | "knock_out"; text: string };

type PairPlan = QaPair & KeyPointChoice;

type Loaded = {
  practice: boolean;
  interviewId: string | null;
  applicationId: string | null;
  roleTitle: string;
  /** ADR-029: the role's interview language (what the agents write in). */
  language: string;
  rubricVersionId: string;
  segments: CoreSegment[];
  pairs: PairPlan[];
  /** Where key points come from (D3), to choose them again for exchanges (ADR-033). */
  keyPointOptions?: {
    bank: KeyPointOption[];
    plan: KeyPointOption[];
    suggestions: KeyPointOption[];
  };
  facts: CoreFact[];
  targets: RatingTarget[];
  requirements: { id: string; text: string }[];
  criteria: Criterion[];
  policy: EffectivePolicy;
  limitations: string[];
};

type Analysed = {
  answers: NewAnswerEvaluation[];
  cvChecks: NewCvCheck[];
  ratings: NewRating[];
  policyChecks: NewPolicyCheck[];
  counts: Record<string, number>;
  draftScore: ScoreValues;
};

type Report = {
  status: "draft" | "needs_review";
  sections: ReportSections;
  critic: { pass: boolean; issues: CriticIssue[] };
  blocked: number;
};

const State = Annotation.Root({
  sessionId: Annotation<string>(),
  applicationId: Annotation<string | null>(),
  loaded: Annotation<Loaded>(),
  analysed: Annotation<Analysed>(),
  report: Annotation<Report>(),
  assessmentId: Annotation<string | null>(),
});
type S = typeof State.State;

const safetyContext = (runtime: WorkflowRuntime): SafetyCheckContext => ({
  workspace: runtime.workspace,
  workflowRunId: runtime.runId,
  budget: runtime.budget,
  signal: runtime.signal,
});

/** Budget and cancellation end the run; anything else degrades the one agent's items. */
const fatal = (err: unknown) =>
  isAiError(err, "BUDGET_EXCEEDED") || isAiError(err, "RUN_CANCELLED");

/* -------------------------------------------------------------------------------- load */

async function load(
  scope: Parameters<Parameters<WorkflowRuntime["withScope"]>[0]>[0],
  sessionId: string,
): Promise<Loaded> {
  const session = await getSession(scope, sessionId);
  if (!session) throw new WorkflowError("ASSESSMENT_NOT_FOUND");
  if (session.status !== "completed") throw new WorkflowError("ASSESSMENT_NOT_COMPLETED");
  const practice = session.kind === "practice";

  let roleId: string;
  let rubricVersionId: string | null;
  let interviewId: string | null = null;
  let applicationId: string | null = null;
  let facts: CoreFact[];
  if (practice) {
    if (!session.practiceRoleId || !session.practicePersonaId)
      throw new WorkflowError("ASSESSMENT_NOT_FOUND");
    roleId = session.practiceRoleId;
    rubricVersionId = session.practiceRubricVersionId;
    const persona = await getPersona(scope, session.practicePersonaId);
    facts = profileFactList(persona?.profile);
  } else {
    const interview = session.interviewId
      ? await getInterview(scope, session.interviewId, { kind: "all" })
      : null;
    const application = interview ? await getApplication(scope, interview.applicationId) : null;
    if (!interview || !application) throw new WorkflowError("ASSESSMENT_NOT_FOUND");
    interviewId = interview.id;
    applicationId = application.id;
    roleId = application.jobRoleId;
    rubricVersionId = interview.rubricVersionId;
    const profile = await latestProfile(scope, application.candidateId);
    const parsed = profile ? CandidateProfileData.safeParse(profile.data) : null;
    facts = prepareFacts(parsed?.success ? parsed.data : null).facts.map((f) => ({
      id: f.id,
      text: f.text,
      quote: f.span?.quote ?? f.text,
    }));
  }

  const role = await getRole(scope, roleId);
  const roleFacts = await loadPolicyRoleFacts(scope, roleId, rubricVersionId);
  if (!role || !roleFacts.rubricVersion) throw new WorkflowError("ASSESSMENT_NO_RUBRIC");
  const policy = await getEffectivePolicy(scope, roleId, roleFacts);
  const competencies = await listCompetencies(scope, [roleFacts.rubricVersion.id]);

  const speakers = new Map<string, SpeakerRole>(
    (await listSpeakers(scope, sessionId)).map((s) => [s.speaker, s.role]),
  );
  const raw = (await listSegments(scope, sessionId)).filter((s) => s.text && s.text.trim());
  const segments: CoreSegment[] = raw.map((s) => ({
    id: s.id,
    seq: s.seq,
    startMs: s.startMs,
    endMs: s.endMs,
    role: roleOf(s, speakers),
    text: s.text!,
  }));
  if (!segments.some((s) => s.role === "candidate"))
    throw new WorkflowError(
      segments.length && segments.every((s) => s.role !== "interviewer")
        ? "ASSESSMENT_NO_SPEAKERS"
        : "ASSESSMENT_NO_TRANSCRIPT",
    );

  // Key points (D3): question bank, interview plan, live suggestions.
  const plan: KeyPointOption[] = [];
  if (interviewId) {
    const p = await getPlanForInterview(scope, interviewId);
    if (p)
      for (const i of await listPlanItems(scope, p.id))
        plan.push({ id: i.id, text: i.question, keyPoints: i.keyPoints.map((k) => k.text) });
  }
  const suggestions: KeyPointOption[] = (await listSuggestions(scope, sessionId)).map((x) => ({
    id: x.id,
    text: x.question,
    keyPoints: x.keyPoints.map((k) => k.text),
  }));
  const bank: KeyPointOption[] = [];
  const answers = await listQuestionBankAnswers(scope);
  for (const docId of new Set(answers.map((a) => a.kbDocumentId))) {
    const chunks = new Map((await listKbChunks(scope, docId)).map((c) => [c.id, c.text]));
    for (const a of answers.filter((x) => x.kbDocumentId === docId)) {
      const text = chunks.get(a.chunkRef);
      if (text) bank.push({ id: a.chunkRef, text, keyPoints: a.keyPoints });
    }
  }
  const pairs = pairQuestions(segments).map((p) => ({
    ...p,
    ...chooseKeyPoints(p.questionText, { bank, plan, suggestions }),
  }));

  const requirementText = new Map(roleFacts.requirementRows.map((r) => [r.id, r.text]));
  const criteria: Criterion[] = [
    ...policy.mustHaves.flatMap((id) => {
      const text = requirementText.get(id);
      return text ? [{ id, kind: "must_have" as const, text }] : [];
    }),
    ...policy.knockOuts.map((k) => ({ id: k.id, kind: "knock_out" as const, text: k.text })),
  ];

  const events = await listSessionEvents(scope, sessionId);
  let pausedMs = 0;
  let pausedAt: number | null = null;
  for (const e of events) {
    if (e.type === "paused") pausedAt = e.atMs;
    if (e.type === "resumed" && pausedAt !== null) {
      pausedMs += Math.max(0, e.atMs - pausedAt);
      pausedAt = null;
    }
  }
  const limitations = transcriptLimitations({
    pendingSegments: raw.filter((s) => s.speaker === "pending").length,
    reconnects: events.filter((e) => e.type === "reconnected").length,
    pausedMs,
  });

  return {
    practice,
    interviewId,
    applicationId,
    // With its level when set (D17): the report's verdict is judged against the role's level.
    roleTitle: role.seniority ? `${role.title} (${role.seniority} level)` : role.title,
    // The language the candidate actually spoke (ADR-029), else the role's setting.
    // D37: an Arabic interview's analysis is written in English.
    language: aiWritingLanguage(
      detectLanguage(
        segments
          .filter((s) => s.role === "candidate")
          .map((s) => s.text)
          .join(" ")
          .slice(0, 4_000),
      ) ?? role.interviewLanguage,
    ),
    rubricVersionId: roleFacts.rubricVersion.id,
    segments,
    pairs,
    keyPointOptions: { bank, plan, suggestions },
    facts,
    targets: ratingTargets(
      competencies.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        indicators: c.indicators,
        anchors: c.anchors,
        defaultWeight: c.defaultWeight,
      })),
      policy,
    ),
    requirements: roleFacts.requirementRows.map((r) => ({ id: r.id, text: r.text })),
    criteria,
    policy,
    limitations,
  };
}

/* ----------------------------------------------------------------------------- analyse */

function transcriptFor(l: Loaded, opts: { candidateOnly?: boolean } = {}): string {
  // ADR-035: steps that only ever quote the candidate (CV consistency, policy) read only the
  // candidate's lines: about half the input, and nothing the interviewer said can be credited.
  const segs = opts.candidateOnly ? l.segments.filter((x) => x.role === "candidate") : l.segments;
  const text = renderTranscript(segs).text;
  return text.length > TRANSCRIPT_CHARS ? text.slice(0, TRANSCRIPT_CHARS) : text;
}

async function analyse(
  l: Loaded,
  deps: { executor: AgentExecutor },
  runtime: WorkflowRuntime,
): Promise<Analysed> {
  const counts: Record<string, number> = {};
  const bump = (k: string, n = 1) => {
    counts[k] = (counts[k] ?? 0) + n;
  };
  const candidate = l.segments.filter((s) => s.role === "candidate");
  const byId = new Map(l.segments.map((s) => [s.id, s]));
  const transcript = transcriptFor(l);
  const candidateLines = transcriptFor(l, { candidateOnly: true });
  const run = <O>(agentId: string, input: unknown) =>
    runtime.limit(
      async () =>
        (
          await deps.executor.run<O>(agentId, input, {
            ...runtime.agentContext,
            language: l.language,
          })
        ).output,
    );

  // 0. ADR-033: group the transcript into exchanges, so the hints, rephrasing and explanations
  // the interviewer gave are judged with the answer. The mechanical pairs (D2) stay the
  // fallback when the grouping fails or its ranges don't hold.
  let pairs: PairPlan[] = l.pairs;
  const lines = exchangeLines(l.segments);
  if (lines.length >= 4 && l.keyPointOptions) {
    try {
      const out = await run<ExchangesOutput>(exchangesAgent.id, {
        roleTitle: l.roleTitle,
        lines: lines.map((x) => ({
          role: x.role === "candidate" ? ("candidate" as const) : ("interviewer" as const),
          atMs: x.startMs,
          text: x.text,
        })),
      });
      const grouped = exchangePairs(lines, out.exchanges);
      if (grouped?.length)
        pairs = grouped.map((p) => ({
          ...p,
          ...chooseKeyPoints(p.questionText, l.keyPointOptions!),
        }));
      else bump("EXCHANGES_INVALID");
    } catch (err) {
      if (fatal(err)) throw err;
      bump("EXCHANGES_FAILED");
    }
  }

  // 1. Answer evaluator, batches of 6 (D4).
  const answers: NewAnswerEvaluation[] = pairs.map((p) => ({
    questionText: p.questionText,
    questionSegmentIds: p.questionSegmentIds,
    answerSegmentIds: p.answerSegmentIds,
    answerQuote: "",
    atMs: p.atMs,
    planItemId: p.planItemId,
    suggestionId: p.suggestionId,
    keyPointSource: p.source,
    keyPoints: p.keyPoints,
    verdict: "unclear",
    right: "",
    missing: "",
    confidence: "low",
    failed: true,
  }));
  const batches: PairPlan[][] = [];
  for (let i = 0; i < pairs.length; i += EVALUATOR_BATCH)
    batches.push(pairs.slice(i, i + EVALUATOR_BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      try {
        const out = await run<EvaluatorOutput>(answerEvaluatorAgent.id, {
          roleTitle: l.roleTitle,
          requirements: l.requirements,
          pairs: batch.map((p) => ({
            index: p.index,
            question: p.questionText,
            answer: p.answerText,
            keyPoints: p.keyPoints,
            keyPointSource: p.source,
            ...(p.exchange ? { exchange: p.exchange } : {}),
          })),
        });
        const inBatch = new Set(batch.map((p) => p.index));
        for (const a of out.answers) {
          if (!inBatch.has(a.pairIndex)) {
            bump("UNKNOWN_ID");
            continue;
          }
          const pair = pairs[a.pairIndex]!;
          const segs = pair.answerSegmentIds.map((id) => byId.get(id)!).filter(Boolean);
          const located = a.answerQuote ? locateInSegments(a.answerQuote, segs) : null;
          if (a.answerQuote && !located) bump("QUOTE_NOT_FOUND");
          // ADR-033: a correct answer reached only after substantial help is partly the
          // interviewer's; the cap holds even if the model forgets it.
          const verdict =
            a.guidance === "substantial" && a.verdict === "correct"
              ? "partially_correct"
              : a.verdict;
          if (verdict !== a.verdict) bump("GUIDED_CAPPED");
          answers[a.pairIndex] = {
            ...answers[a.pairIndex]!,
            verdict,
            answerQuote: located?.quote ?? "",
            right: a.right.trim(),
            missing: a.missing.trim(),
            confidence: a.confidence,
            guidance: a.guidance,
            interviewerSupplied: a.guidance === "none" ? "" : a.interviewerSupplied.trim(),
            failed: false,
          };
        }
      } catch (err) {
        if (fatal(err)) throw err;
        bump("FAILED");
      }
    }),
  );
  const answerReview = answers.map(
    (a) =>
      `${a.questionText.slice(0, 160)} → ${a.failed ? "not evaluated" : a.verdict}${
        a.guidance && a.guidance !== "none"
          ? ` (after ${a.guidance} help from the interviewer)`
          : ""
      }`,
  );

  // 2. CV consistency, assessors and policy, side by side (at most 4 at once).
  const claims = l.facts.slice(0, CV_CLAIMS);
  const factById = new Map(l.facts.map((f) => [f.id, f]));
  const cvTask = (async (): Promise<NewCvCheck[]> => {
    if (!claims.length) return [];
    try {
      const out = await run<CvOutput>(cvConsistencyAgent.id, {
        facts: claims.map((f) => ({ id: f.id, text: f.text })),
        transcript: candidateLines,
      });
      const seen = new Set<string>();
      return out.checks.flatMap((c): NewCvCheck[] => {
        const fact = factById.get(c.factId);
        if (!fact || seen.has(fact.id)) {
          bump(fact ? "DUPLICATE" : "UNKNOWN_ID");
          return [];
        }
        seen.add(fact.id);
        let result = c.result;
        let located: ReturnType<typeof locateInSegments> = null;
        if (result !== "not_discussed") {
          located = c.transcriptQuote ? locateInSegments(c.transcriptQuote, candidate) : null;
          if (!located) {
            bump("QUOTE_NOT_FOUND");
            result = "not_discussed";
          }
        }
        return [
          {
            factId: fact.id,
            cvQuote: fact.quote.slice(0, 400),
            result,
            transcriptQuote: located?.quote ?? null,
            transcriptSegmentIds: located?.segmentIds ?? [],
            atMs: located?.atMs ?? null,
            note: result === c.result ? c.note.trim() : "",
            failed: false,
          },
        ];
      });
    } catch (err) {
      if (fatal(err)) throw err;
      bump("FAILED");
      return [];
    }
  })();

  const ratingBase = (t: RatingTarget) => ({
    target: t.target,
    competencyId: t.competencyId,
    languageId: t.languageId,
    label: t.label,
    weight: t.weight,
  });
  // A model's rating becomes a stored rating only with quotes found in the candidate's lines.
  const toRating = (t: RatingTarget, out: RatingOutput): NewRating => {
    const evidence = out.evidence.flatMap((e) => {
      const loc = locateInSegments(e.quote, candidate);
      if (!loc) {
        bump("QUOTE_NOT_FOUND");
        return [];
      }
      return [{ evidence: loc as Evidence, supports: e.supports }];
    });
    const limitations = out.limitations.map((x) => x.trim()).filter(Boolean);
    let level = out.level;
    if (level !== "not_assessed" && !evidence.some((e) => e.supports)) {
      level = "not_assessed";
      limitations.unshift("Not assessed: the quotes given couldn't be found in the transcript.");
      bump("NO_EVIDENCE");
    }
    return {
      ...ratingBase(t),
      proposedLevel: level,
      anchorLevel: level === "not_assessed" ? null : (out.anchorLevel ?? level),
      rationale:
        level === "not_assessed" && out.level !== "not_assessed" ? "" : out.rationale.trim(),
      evidence,
      limitations: limitations.slice(0, 4),
      failed: false,
    };
  };
  const failedRating = (t: RatingTarget): NewRating => ({
    ...ratingBase(t),
    proposedLevel: "not_assessed",
    anchorLevel: null,
    rationale: "",
    evidence: [],
    limitations: [FAILED],
    failed: true,
  });

  // ADR-035: the role's competencies in one call (the transcript read once); communication and
  // the required languages keep their own assessors, which follow content-only rules.
  const plain = l.targets.filter(
    (t): t is Extract<RatingTarget, { target: "competency" }> =>
      t.target === "competency" && !t.communication,
  );
  const competencyTask = (async (): Promise<Map<RatingTarget, NewRating>> => {
    const out = new Map<RatingTarget, NewRating>();
    if (!plain.length) return out;
    try {
      const res = await run<CompetenciesOutput>(competenciesAssessorAgent.id, {
        competencies: plain.map((t, i) => ({
          key: `c${i + 1}`,
          name: t.label,
          description: t.description,
          indicators: t.indicators,
          anchors: t.anchors,
        })),
        answerReview,
        transcript,
      });
      for (const r of res.ratings) {
        const t = plain[Number(r.key.replace(/^c/, "")) - 1];
        if (!t || out.has(t)) {
          bump(t ? "DUPLICATE" : "UNKNOWN_ID");
          continue;
        }
        out.set(t, toRating(t, r));
      }
    } catch (err) {
      if (fatal(err)) throw err;
      bump("FAILED");
    }
    for (const t of plain) if (!out.has(t)) out.set(t, failedRating(t));
    return out;
  })();
  const ratingTasks = l.targets.map(async (t): Promise<NewRating> => {
    if (t.target === "competency" && !t.communication) return (await competencyTask).get(t)!;
    try {
      const out =
        t.target === "language"
          ? await run<RatingOutput>(languageAssessorAgent.id, {
              language: t.language,
              level: t.level,
              transcript,
            })
          : await run<RatingOutput>(communicationAssessorAgent.id, {
              competency: {
                name: t.label,
                description: t.description,
                indicators: t.indicators,
                anchors: t.anchors,
              },
              answerReview,
              transcript,
            });
      return toRating(t, out);
    } catch (err) {
      if (fatal(err)) throw err;
      bump("FAILED");
      return failedRating(t);
    }
  });

  const policyTask = (async (): Promise<NewPolicyCheck[]> => {
    if (!l.criteria.length) return [];
    const failedAll = () =>
      l.criteria.map((c) => ({
        criterion: c.kind,
        criterionId: c.id,
        label: c.text,
        result: "unknown" as const,
        evidence: [],
        failed: true,
      }));
    try {
      const out = await run<PolicyOutput>(policyAgent.id, {
        criteria: l.criteria,
        facts: l.facts.map((f) => ({ id: f.id, text: f.text })),
        transcript: candidateLines,
      });
      const byCrit = new Map(out.checks.map((c) => [c.criterionId, c]));
      return l.criteria.map((c) => {
        const got = byCrit.get(c.id);
        const evidence = (got?.evidence ?? []).flatMap((e): Evidence[] => {
          const loc =
            e.source === "cv"
              ? e.factId && factById.get(e.factId)
                ? locateInFact(e.quote, factById.get(e.factId)!)
                : null
              : locateInSegments(e.quote, candidate);
          if (!loc) bump("QUOTE_NOT_FOUND");
          return loc ? [loc] : [];
        });
        const result = policyResult(got?.result ?? "unknown", evidence);
        return {
          criterion: c.kind,
          criterionId: c.id,
          label: c.text,
          result,
          evidence,
          failed: !got,
        };
      });
    } catch (err) {
      if (fatal(err)) throw err;
      bump("FAILED");
      return failedAll();
    }
  })();

  const [cvChecks, ratings, policyChecks] = await Promise.all([
    cvTask,
    Promise.all(ratingTasks),
    policyTask,
  ]);

  return { answers, cvChecks, ratings, policyChecks, counts, draftScore: draftScore(l, ratings) };
}

/** The draft score from proposed levels (Req 6.4), with labels for the breakdown. */
function draftScore(l: Loaded, ratings: NewRating[]): ScoreValues {
  const res = computeScore({
    ratings: ratings.map((r) => ({
      id: r.competencyId ?? r.languageId!,
      level: r.proposedLevel,
      weight: r.weight,
    })),
    coverageThreshold: l.policy.coverageThreshold,
  });
  const label = new Map(ratings.map((r) => [r.competencyId ?? r.languageId!, r.label]));
  return {
    score: res.score,
    coverage: res.coverage,
    coverageThreshold: l.policy.coverageThreshold,
    breakdown: res.breakdown.map((b) => ({ ...b, label: label.get(b.id) ?? "" })),
    // Knock-outs flag only what a person confirmed as not met: none yet in a draft.
    knockOutFlags: knockOutFlags([]),
    formulaVersion: SCORE_FORMULA_VERSION,
    policyVersion: l.policy.version,
  };
}

/* ------------------------------------------------------------------------------ report */

function findingsOf(
  l: Loaded,
  a: Analysed,
): Omit<WriterInput, "repair" | "transcript" | "rules" | "roleTitle"> {
  const score = a.draftScore.score === null ? "Insufficient evidence" : String(a.draftScore.score);
  // The quotes behind each finding (already located in the transcript or CV by code), so the
  // critic can check the report's quotes against them: without them it flagged every quote as
  // QUOTE_MISMATCH in the first run on the real provider (18 Nov 2026).
  const quoted = (qs: string[]) =>
    qs.length
      ? ` (quotes: ${qs
          .slice(0, 3)
          .map((q) => `“${q}”`)
          .join(" ")})`
      : "";
  return {
    requirements: l.requirements.map((r) => r.text),
    answers: a.answers.map(
      (x) =>
        `${x.questionText.slice(0, 200)} → ${x.failed ? "not evaluated" : x.verdict}${x.right ? `; right: ${x.right}` : ""}${x.missing ? `; missing: ${x.missing}` : ""}${quoted(x.answerQuote ? [x.answerQuote] : [])}`,
    ),
    cvChecks: a.cvChecks.map(
      (c) =>
        `CV: “${c.cvQuote}” → ${c.result}${c.transcriptQuote ? ` (said: “${c.transcriptQuote}”)` : ""}`,
    ),
    ratings: a.ratings.map(
      (r) =>
        `${r.label} (weight ${r.weight}): ${RATING_LABELS[r.proposedLevel]}${r.rationale ? `: ${r.rationale}` : ""}${quoted(r.evidence.map((e) => e.evidence.quote))}`,
    ),
    policy: a.policyChecks.map(
      (p) =>
        `${p.criterion === "must_have" ? "Must-have" : "Knock-out"}: ${p.label} → ${p.result}${quoted(p.evidence.map((e) => e.quote))}`,
    ),
    score: `${score} (coverage ${Math.round(a.draftScore.coverage * 100)}%)`,
  };
}

const findingsText = (f: ReturnType<typeof findingsOf>, role: string) =>
  [
    `Role: ${role}`,
    "Requirements:",
    ...f.requirements.map((x) => `- ${x}`),
    "Answer review:",
    ...f.answers.map((x) => `- ${x}`),
    "CV checks:",
    ...f.cvChecks.map((x) => `- ${x}`),
    "Proposed ratings:",
    ...f.ratings.map((x) => `- ${x}`),
    "Policy checks:",
    ...f.policy.map((x) => `- ${x}`),
    `Draft score: ${f.score}`,
  ].join("\n");

const SECTIONS = ["strengths", "concerns", "jobFit", "openQuestions"] as const;

function draftText(r: ReportSections): string {
  const lines = [`overview[0]: ${r.overview ?? ""}`, `summary[0]: ${r.summary}`];
  for (const k of SECTIONS)
    r[k].forEach((item, i) =>
      lines.push(
        `${k}[${i}]: ${item.text}${item.evidence.length ? ` (quotes: ${item.evidence.map((e) => `“${e.quote}”`).join(" ")})` : ""}`,
      ),
    );
  lines.push(`verdict[0]: ${r.verdict ?? ""}`);
  return lines.join("\n");
}

/** Writer output → report sections with located evidence; unquoted strengths and concerns drop. */
function toSections(
  out: WriterOutput,
  candidate: CoreSegment[],
  bump: (k: string) => void,
): ReportSections {
  const items = (xs: WriterOutput["strengths"], needEvidence: boolean): ReportItem[] =>
    xs.flatMap((x) => {
      const evidence = x.quotes.flatMap((q) => {
        const loc = locateInSegments(q, candidate);
        if (!loc) bump("QUOTE_NOT_FOUND");
        return loc ? [loc as Evidence] : [];
      });
      if (!x.text.trim() || (needEvidence && evidence.length === 0)) {
        bump("UNSUPPORTED_ITEM");
        return [];
      }
      return [{ text: x.text.trim().slice(0, 400), evidence }];
    });
  return {
    overview: out.overview.trim().slice(0, 800),
    summary: out.summary.trim().slice(0, 1_500),
    strengths: items(out.strengths, true),
    concerns: items(out.concerns, true),
    jobFit: items(out.jobFit, false),
    openQuestions: items(out.openQuestions, false),
    verdict: out.verdict.trim().slice(0, 800),
  };
}

async function report(
  l: Loaded,
  a: Analysed,
  deps: { executor: AgentExecutor; safety: SafetyChecker },
  runtime: WorkflowRuntime,
): Promise<{ report: Report; counts: Record<string, number>; analysed: Analysed }> {
  const counts = { ...a.counts };
  const bump = (k: string, n = 1) => {
    counts[k] = (counts[k] ?? 0) + n;
  };
  const candidate = l.segments.filter((s) => s.role === "candidate");
  const findings = findingsOf(l, a);
  const rules = l.policy.rules.map((r) => r.text);
  const transcript = transcriptFor(l);
  const write = async (repair: string[] | null) =>
    toSections(
      (
        await deps.executor.run<WriterOutput>(
          reportWriterAgent.id,
          { roleTitle: l.roleTitle, rules, transcript, repair, ...findings },
          { ...runtime.agentContext, language: l.language },
        )
      ).output,
      candidate,
      bump,
    );
  const critique = async (sections: ReportSections) =>
    (
      await deps.executor.run<CriticOutput>(
        criticAgent.id,
        { rules, draft: draftText(sections), findings: findingsText(findings, l.roleTitle) },
        { ...runtime.agentContext, language: l.language },
      )
    ).output;

  let sections: ReportSections;
  let critic: { pass: boolean; issues: CriticIssue[] };
  try {
    sections = await write(null);
    critic = await critique(sections);
    if (!critic.pass) {
      sections = await write([...new Set(critic.issues.map((i) => i.code))]);
      critic = await critique(sections);
    }
  } catch (err) {
    if (fatal(err)) throw err;
    bump("FAILED");
    sections = {
      overview: "",
      summary: "",
      strengths: [],
      concerns: [],
      jobFit: [],
      openQuestions: [],
      verdict: "",
    };
    critic = { pass: false, issues: [] };
  }

  // Fairness guard (Req 7.3): every model sentence, report context, fails closed.
  type Ref =
    | { k: "summary" | "overview" | "verdict" }
    | { k: "item"; section: (typeof SECTIONS)[number]; i: number }
    | { k: "rating"; i: number; field: "rationale" }
    | { k: "answer"; i: number; field: "right" | "missing" }
    | { k: "cv"; i: number };
  const refs: Ref[] = [];
  const texts: string[] = [];
  const push = (r: Ref, t: string) => {
    if (t.trim()) {
      refs.push(r);
      texts.push(t);
    }
  };
  push({ k: "overview" }, sections.overview ?? "");
  push({ k: "summary" }, sections.summary);
  push({ k: "verdict" }, sections.verdict ?? "");
  for (const s of SECTIONS)
    sections[s].forEach((it, i) => push({ k: "item", section: s, i }, it.text));
  a.ratings.forEach((r, i) => push({ k: "rating", i, field: "rationale" }, r.rationale));
  a.answers.forEach((x, i) => {
    push({ k: "answer", i, field: "right" }, x.right);
    push({ k: "answer", i, field: "missing" }, x.missing);
  });
  a.cvChecks.forEach((c, i) => push({ k: "cv", i }, c.note));
  const { verdicts } = texts.length
    ? await deps.safety.check(texts, "report", safetyContext(runtime))
    : { verdicts: [] };
  if (verdicts.some((v) => !v.allowed && v.by === "fail_closed"))
    throw new WorkflowError("SAFETY_CHECK_UNAVAILABLE");
  const analysed: Analysed = {
    ...a,
    ratings: a.ratings.map((r) => ({ ...r })),
    answers: a.answers.map((x) => ({ ...x })),
    cvChecks: a.cvChecks.map((c) => ({ ...c })),
  };
  const dropItems = new Map<string, Set<number>>();
  let blocked = 0;
  verdicts.forEach((v, n) => {
    if (v.allowed) return;
    blocked++;
    const r = refs[n]!;
    if (r.k === "summary" || r.k === "overview" || r.k === "verdict")
      sections = { ...sections, [r.k]: "" };
    else if (r.k === "item") {
      const set = dropItems.get(r.section) ?? new Set<number>();
      set.add(r.i);
      dropItems.set(r.section, set);
    } else if (r.k === "rating") analysed.ratings[r.i]!.rationale = "";
    else if (r.k === "answer") analysed.answers[r.i]![r.field] = "";
    else if (r.k === "cv") analysed.cvChecks[r.i]!.note = "";
  });
  for (const [section, set] of dropItems)
    sections = {
      ...sections,
      [section]: sections[section as (typeof SECTIONS)[number]].filter((_, i) => !set.has(i)),
    };
  if (blocked) bump("BLOCKED", blocked);
  analysed.counts = counts;
  return {
    report: { status: critic.pass ? "draft" : "needs_review", sections, critic, blocked },
    counts,
    analysed,
  };
}

/* ---------------------------------------------------------------------------- workflow */

export function assessmentWorkflow(deps: {
  executor: AgentExecutor;
  safety: SafetyChecker;
}): WorkflowDefinition<{ sessionId: string; applicationId: string | null }> {
  return {
    ...WORKFLOW_SPECS["assessment.analyse"],
    build(runtime, checkpointer) {
      return new StateGraph(State)
        .addNode("load", async (s: S): Promise<Partial<S>> => ({
          loaded: await runtime.withScope((scope) => load(scope, s.sessionId)),
        }))
        .addNode("analyse", async (s: S): Promise<Partial<S>> => ({
          analysed: await analyse(s.loaded, deps, runtime),
        }))
        .addNode("write_report", async (s: S): Promise<Partial<S>> => {
          const r = await report(s.loaded, s.analysed, deps, runtime);
          return { report: r.report, analysed: r.analysed };
        })
        .addNode("store", async (s: S): Promise<Partial<S>> => {
          const id = await runtime.withScope(async (scope) => {
            const l = s.loaded;
            const a = s.analysed;
            const row = await insertAssessment(scope, {
              sessionId: s.sessionId,
              interviewId: l.interviewId,
              applicationId: l.applicationId,
              practice: l.practice,
              rubricVersionId: l.rubricVersionId,
              workspacePolicyId: l.policy.workspacePolicyId,
              rolePolicyId: l.policy.rolePolicyId,
              policyVersion: l.policy.version,
              workflowRunId: runtime.runId,
              counts: a.counts,
              limitations: l.limitations,
              createdBy: runtime.workspace.userId,
              answers: a.answers,
              cvChecks: a.cvChecks,
              ratings: a.ratings,
              policyChecks: a.policyChecks,
              draftScore: a.draftScore,
              report: s.report,
            });
            await recordAudit(scope, {
              action: "assessment.ready",
              resourceType: "session",
              resourceId: s.sessionId,
              metadata: {
                assessmentId: row.id,
                workflowRunId: runtime.runId,
                practice: l.practice,
                answers: a.answers.length,
                ratings: a.ratings.length,
                counts: a.counts,
              },
            });
            return row.id;
          });
          return { assessmentId: id };
        })
        .addEdge(START, "load")
        .addEdge("load", "analyse")
        .addEdge("analyse", "write_report")
        .addEdge("write_report", "store")
        .addEdge("store", END)
        .compile({ checkpointer });
    },
  };
}
