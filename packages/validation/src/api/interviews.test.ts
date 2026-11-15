import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AddPlanItem,
  AddPlanTemplates,
  CarryOverItem,
  CoverageEntry,
  EditPlanItem,
  GeneratePlan,
  INTERVIEW_STATUSES,
  InterviewJobPayload,
  JOB_PAYLOADS,
  JOB_QUEUE_OPTIONS,
  JOBS,
  KeyPoint,
  KeyPointInput,
  PlanClaim,
  PlanGap,
  PlanGeneration,
  PlanItemView,
  PlanSettings,
  PlanView,
  PREP_STATUSES,
  PrepStatusView,
  ProfileFact,
  ProfileFactId,
  ReorderPlan,
  ScheduleInterview,
  SourceRef,
  UpdateInterview,
} from "../index";

const uuid = "11111111-1111-4111-8111-111111111111";
const uuid2 = "22222222-2222-4222-8222-222222222222";
const req = { kind: "requirement", requirementId: uuid } as const;

const schedule = {
  applicationId: uuid,
  roundType: "technical",
  scheduledAt: "2026-11-20T09:30:00Z",
  interviewerIds: [uuid2],
};

describe("shared contracts (spec 05 design, A1, A10)", () => {
  it("lists all six interview statuses and the five prep statuses", () => {
    expect(INTERVIEW_STATUSES).toEqual([
      "scheduled",
      "in_progress",
      "syncing",
      "completed",
      "failed",
      "cancelled",
    ]);
    expect(PREP_STATUSES).toEqual(["none", "queued", "running", "ready", "failed"]);
    expect(
      PrepStatusView.safeParse({
        status: "failed",
        errorCode: "PREP_NO_INPUT",
        updatedAt: "2026-11-20T09:30:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("exports ProfileFactId and uses it in ProfileFact (no behaviour change)", () => {
    expect(ProfileFactId.safeParse("f_abcdefgh").success).toBe(true);
    expect(ProfileFactId.safeParse("f_x").success).toBe(false);
    expect(ProfileFactId.safeParse(uuid).success).toBe(false);
    expect(ProfileFact.shape.id).toBe(ProfileFactId);
  });

  it("rejects a UUID as a fact ID and a fact ID as a UUID", () => {
    expect(SourceRef.safeParse({ kind: "cv", factId: uuid, quote: "React" }).success).toBe(false);
    expect(SourceRef.safeParse({ kind: "cv", factId: "f_abcdefgh", quote: "React" }).success).toBe(
      true,
    );
    expect(SourceRef.safeParse({ kind: "plan_item", planItemId: "f_x" }).success).toBe(false);
    expect(SourceRef.safeParse({ kind: "requirement", requirementId: "f_abcdefgh" }).success).toBe(
      false,
    );
  });

  it("accepts each source kind and rejects extra keys and unknown kinds", () => {
    for (const s of [
      { kind: "cv", factId: "f_abcdefgh", quote: "Led a team", charStart: 10, charEnd: 20 },
      req,
      { kind: "competency", competencyId: uuid },
      { kind: "competency", competencyId: uuid, anchorLevel: "meets" },
      { kind: "plan_item", planItemId: uuid },
      { kind: "previous_report", reportId: uuid },
    ]) {
      expect(SourceRef.safeParse(s).success, JSON.stringify(s)).toBe(true);
    }
    expect(SourceRef.safeParse({ ...req, note: "x" }).success).toBe(false);
    expect(
      SourceRef.safeParse({ kind: "cv", factId: "f_abcdefgh", quote: "x", url: "https://x" })
        .success,
    ).toBe(false);
    expect(SourceRef.safeParse({ kind: "transcript", segmentIds: [uuid] }).success).toBe(false);
    expect(
      SourceRef.safeParse({ kind: "competency", competencyId: uuid, anchorLevel: "great" }).success,
    ).toBe(false);
  });

  it("limits CV quotes to 400 characters and needs a consistent span", () => {
    const cv = { kind: "cv", factId: "f_abcdefgh" } as const;
    expect(SourceRef.safeParse({ ...cv, quote: "x".repeat(400) }).success).toBe(true);
    expect(SourceRef.safeParse({ ...cv, quote: "x".repeat(401) }).success).toBe(false);
    expect(SourceRef.safeParse({ ...cv, quote: "" }).success).toBe(false);
    expect(SourceRef.safeParse({ ...cv, quote: "abc", charStart: 5 }).success).toBe(false);
    expect(SourceRef.safeParse({ ...cv, quote: "abc", charStart: 5, charEnd: 5 }).success).toBe(
      false,
    );
  });

  it("needs a key point of at most 160 characters with 1 to 3 sources", () => {
    expect(KeyPoint.safeParse({ text: "Explains indexing", sources: [req] }).success).toBe(true);
    expect(KeyPoint.safeParse({ text: "x".repeat(161), sources: [req] }).success).toBe(false);
    expect(KeyPoint.safeParse({ text: "Explains indexing", sources: [] }).success).toBe(false);
    expect(KeyPoint.safeParse({ text: "Explains indexing" }).success).toBe(false);
    expect(
      KeyPoint.safeParse({ text: "Explains indexing", sources: [req, req, req, req] }).success,
    ).toBe(false);
    expect(KeyPoint.safeParse({ text: "x", sources: [req], extra: 1 }).success).toBe(false);
    // Human key points are also held to 25 words.
    const long = Array(26).fill("word").join(" ");
    expect(KeyPointInput.safeParse({ text: long, sources: [req] }).success).toBe(false);
  });
});

describe("interview request bodies", () => {
  it("accepts a schedule body and blanks an empty note to null", () => {
    const parsed = ScheduleInterview.parse({ ...schedule, note: "  " });
    expect(parsed.note).toBeNull();
    expect(
      ScheduleInterview.safeParse({ ...schedule, scheduledAt: "2026-11-20T10:30:00+01:00" })
        .success,
    ).toBe(true);
  });

  it("limits planned duration to 10–240 minutes and the note to 1,000 characters", () => {
    for (const [d, ok] of [
      [9, false],
      [10, true],
      [240, true],
      [241, false],
      [45.5, false],
    ] as const) {
      expect(ScheduleInterview.safeParse({ ...schedule, plannedDurationMin: d }).success).toBe(ok);
    }
    expect(ScheduleInterview.safeParse({ ...schedule, note: "x".repeat(1_000) }).success).toBe(
      true,
    );
    expect(ScheduleInterview.safeParse({ ...schedule, note: "x".repeat(1_001) }).success).toBe(
      false,
    );
  });

  it("needs 1 to 8 distinct interviewers and a time with an offset", () => {
    expect(ScheduleInterview.safeParse({ ...schedule, interviewerIds: [] }).success).toBe(false);
    expect(ScheduleInterview.safeParse({ ...schedule, interviewerIds: [uuid, uuid] }).success).toBe(
      false,
    );
    expect(
      ScheduleInterview.safeParse({ ...schedule, scheduledAt: "2026-11-20 09:30" }).success,
    ).toBe(false);
  });

  it("rejects unknown fields, including rubricVersionId on an update", () => {
    expect(ScheduleInterview.safeParse({ ...schedule, status: "completed" }).success).toBe(false);
    expect(UpdateInterview.safeParse({ rubricVersionId: uuid }).success).toBe(false);
    expect(UpdateInterview.safeParse({ note: "x", rubricVersionId: uuid }).success).toBe(false);
    expect(UpdateInterview.safeParse({}).success).toBe(false);
    expect(UpdateInterview.safeParse({ plannedDurationMin: 60 }).success).toBe(true);
  });
});

describe("plan form and generation", () => {
  it("limits the question count to 3–20 and the mix to steps of 10", () => {
    const ok = (questionCount: number, mixTechnicalPct: number) =>
      PlanSettings.safeParse({ questionCount, mixTechnicalPct }).success;
    expect(ok(3, 0)).toBe(true);
    expect(ok(20, 100)).toBe(true);
    expect(ok(8, 60)).toBe(true);
    expect(ok(2, 50)).toBe(false);
    expect(ok(21, 50)).toBe(false);
    expect(ok(8, 55)).toBe(false);
    expect(ok(8, 110)).toBe(false);
    expect(ok(8, -10)).toBe(false);
    expect(
      ScheduleInterview.safeParse({ ...schedule, plan: { questionCount: 21, mixTechnicalPct: 50 } })
        .success,
    ).toBe(false);
  });

  it("takes a number to add (1–10) only for “Generate more”", () => {
    expect(GeneratePlan.safeParse({ mode: "generate" }).success).toBe(true);
    expect(GeneratePlan.safeParse({ mode: "more", add: 3 }).success).toBe(true);
    expect(GeneratePlan.safeParse({ mode: "more", add: 0 }).success).toBe(false);
    expect(GeneratePlan.safeParse({ mode: "more", add: 11 }).success).toBe(false);
    expect(GeneratePlan.safeParse({ mode: "regenerate", add: 3 }).success).toBe(false);
    expect(GeneratePlan.safeParse({ mode: "replace" }).success).toBe(false);
    expect(GeneratePlan.safeParse({ mode: "generate", force: true }).success).toBe(false);
  });
});

describe("plan items", () => {
  const add = {
    revision: 1,
    question: "How did you choose the partition key for the orders table?",
    kind: "technical",
    targetType: "requirement",
    targetId: uuid,
  };

  it("accepts a human question of at most 30 words, with kind and target", () => {
    expect(AddPlanItem.safeParse(add).success).toBe(true);
    const long = Array(31).fill("word").join(" ");
    expect(AddPlanItem.safeParse({ ...add, question: long }).success).toBe(false);
    expect(AddPlanItem.safeParse({ ...add, kind: "personality" }).success).toBe(false);
    expect(AddPlanItem.safeParse({ ...add, targetType: "claim" }).success).toBe(false);
    expect(AddPlanItem.safeParse({ ...add, origin: "ai" }).success).toBe(false);
    expect(AddPlanItem.safeParse({ ...add, revision: 0 }).success).toBe(false);
  });

  it("needs a revision and at least one change on an edit; why is at most 20 words", () => {
    expect(EditPlanItem.safeParse({ revision: 2, pinned: true }).success).toBe(true);
    expect(EditPlanItem.safeParse({ revision: 2 }).success).toBe(false);
    expect(EditPlanItem.safeParse({ pinned: true }).success).toBe(false);
    expect(
      EditPlanItem.safeParse({ revision: 2, why: Array(21).fill("w").join(" ") }).success,
    ).toBe(false);
    expect(EditPlanItem.safeParse({ revision: 2, keyPoints: [] }).success).toBe(true);
    const kp = { text: "Covers indexes", sources: [req] };
    expect(EditPlanItem.safeParse({ revision: 2, keyPoints: Array(5).fill(kp) }).success).toBe(
      false,
    );
    expect(
      EditPlanItem.safeParse({
        revision: 2,
        keyPoints: [{ text: "x".repeat(161), sources: [req] }],
      }).success,
    ).toBe(false);
    expect(
      EditPlanItem.safeParse({ revision: 2, keyPoints: [{ text: "Covers indexes", sources: [] }] })
        .success,
    ).toBe(false);
    expect(EditPlanItem.safeParse({ revision: 2, origin: "human" }).success).toBe(false);
  });

  it("reorders distinct IDs and adds templates with a revision only", () => {
    expect(ReorderPlan.safeParse({ revision: 1, itemIds: [uuid, uuid2] }).success).toBe(true);
    expect(ReorderPlan.safeParse({ revision: 1, itemIds: [uuid, uuid] }).success).toBe(false);
    expect(AddPlanTemplates.safeParse({ revision: 1 }).success).toBe(true);
    expect(AddPlanTemplates.safeParse({ revision: 1, all: true }).success).toBe(false);
  });

  it("validates a plan item view with kind, origin and at least one source", () => {
    const item = {
      id: uuid,
      position: 0,
      origin: "template",
      kind: "behavioural",
      question: "Tell me about the migration.",
      why: "",
      keyPoints: [],
      targetType: "requirement",
      targetId: uuid,
      sources: [req],
      priority: 1,
      pinned: false,
      editedBy: null,
      editedAt: null,
      createdAt: "2026-11-20T09:30:00.000Z",
    };
    expect(PlanItemView.safeParse(item).success).toBe(true);
    expect(PlanItemView.safeParse({ ...item, sources: [] }).success).toBe(false);
    expect(PlanItemView.safeParse({ ...item, origin: "model" }).success).toBe(false);
  });
});

describe("plan JSON shapes", () => {
  const cv = {
    kind: "cv",
    factId: "f_abcdefgh",
    quote: "Led migration",
    charStart: 1,
    charEnd: 14,
  };

  it("validates coverage, claims, gaps and carry-over", () => {
    expect(
      CoverageEntry.safeParse({
        requirementId: uuid,
        level: "none",
        note: "Insufficient evidence in the CV",
        sources: [req],
      }).success,
    ).toBe(true);
    expect(
      CoverageEntry.safeParse({ requirementId: uuid, level: "great", note: "", sources: [req] })
        .success,
    ).toBe(false);
    expect(
      CoverageEntry.safeParse({ requirementId: uuid, level: "strong", note: "", sources: [] })
        .success,
    ).toBe(false);
    expect(
      CoverageEntry.safeParse({
        requirementId: uuid,
        level: "partial",
        note: Array(41).fill("w").join(" "),
        sources: [req],
      }).success,
    ).toBe(false);
    expect(
      PlanClaim.safeParse({ factId: "f_abcdefgh", reason: "Scope unclear", sources: [cv] }).success,
    ).toBe(true);
    expect(
      PlanClaim.safeParse({ factId: "f_abcdefgh", reason: "Scope unclear", sources: [req] })
        .success,
    ).toBe(false);
    expect(
      PlanClaim.safeParse({ factId: "f_abcdefgh", reason: "x", sources: [cv, cv] }).success,
    ).toBe(false);
    expect(
      PlanClaim.safeParse({ factId: "f_abcdefgh", reason: "x", text: "model text", sources: [cv] })
        .success,
    ).toBe(false);
    expect(PlanGap.safeParse({ requirementId: uuid, sources: [req] }).success).toBe(true);
    expect(PlanGap.safeParse({ requirementId: uuid, sources: [cv] }).success).toBe(false);
    expect(
      CarryOverItem.safeParse({
        kind: "question_not_asked",
        planItemId: uuid,
        fromInterviewId: uuid2,
        sources: [{ kind: "plan_item", planItemId: uuid }],
      }).success,
    ).toBe(true);
  });

  it("records generation counts only", () => {
    const gen = {
      origin: "ai",
      workflowRunId: uuid,
      mode: "generate",
      agents: [
        {
          id: "interviews.question_writer",
          version: 1,
          prompt: "interview.prep.questions",
          promptVersion: 1,
        },
      ],
      policyVersion: null,
      dropped: {
        UNKNOWN_ID: 0,
        QUOTE_NOT_FOUND: 1,
        NO_SOURCE: 0,
        BLOCKED: 2,
        TOO_LONG: 0,
        DUPLICATE: 0,
      },
      mixOff: false,
    };
    expect(PlanGeneration.safeParse(gen).success).toBe(true);
    expect(
      PlanGeneration.safeParse({ ...gen, dropped: { ...gen.dropped, BLOCKED: -1 } }).success,
    ).toBe(false);
    expect(PlanGeneration.safeParse({ ...gen, droppedText: ["x"] }).success).toBe(false);
  });

  it("has no score, rating, verdict or ranking field in any plan schema (Req 6.4, 9.3)", () => {
    const schemas = {
      CoverageEntry,
      PlanClaim,
      PlanGap,
      CarryOverItem,
      PlanGeneration,
      PlanItemView,
      PlanView,
      PlanSettings,
      GeneratePlan,
      AddPlanItem,
      EditPlanItem,
      KeyPoint,
      SourceRef,
    };
    const keys = new Set<string>();
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(walk);
      const props = (node as { properties?: Record<string, unknown> }).properties;
      if (props) for (const k of Object.keys(props)) keys.add(k);
      Object.values(node).forEach(walk);
    };
    for (const s of Object.values(schemas)) {
      walk(z.toJSONSchema(s, { io: "input", unrepresentable: "any" }));
    }
    expect(keys.size).toBeGreaterThan(20);
    const forbidden = [...keys].filter((k) =>
      /score|rating|rank|verdict|percent|match|grade|recommend/i.test(k),
    );
    expect(forbidden).toEqual([]);
  });
});

describe("interview.prep.start job", () => {
  it("is in the job contract with an IDs-only payload and cv.parse-like queue options", () => {
    expect(JOBS.interviewPrepStart).toBe("interview.prep.start");
    expect(JOB_PAYLOADS["interview.prep.start"]).toBe(InterviewJobPayload);
    expect(InterviewJobPayload.safeParse({ workspaceId: uuid, interviewId: uuid2 }).success).toBe(
      true,
    );
    expect(
      InterviewJobPayload.safeParse({ workspaceId: uuid, interviewId: uuid2, cvText: "x" }).success,
    ).toBe(false);
    expect(InterviewJobPayload.safeParse({ workspaceId: uuid, interviewId: "x" }).success).toBe(
      false,
    );
    expect(JOB_QUEUE_OPTIONS["interview.prep.start"]).toEqual(JOB_QUEUE_OPTIONS["cv.parse"]);
  });
});
