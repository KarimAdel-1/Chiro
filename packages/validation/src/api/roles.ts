import {
  ANCHOR_LEVELS,
  INTERVIEW_LANGUAGES,
  JOB_ROLE_STATUSES,
  REQUIREMENT_PRIORITIES,
  STAGE_KINDS,
} from "@ii/shared";
import { z } from "zod";

/** API contracts for job roles, requirements, rubrics and pipeline stages (spec 04, Req 2–4, 10). */

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const JobRoleStatus = z.enum(JOB_ROLE_STATUSES);

const roleFields = {
  title: text(120).min(2, "Use at least 2 characters"),
  team: optionalText(80),
  seniority: optionalText(60),
  employmentType: optionalText(60),
  locationType: optionalText(60),
  salaryRange: optionalText(80),
  description: text(20_000).default(""),
  status: JobRoleStatus.default("draft"),
  /** ADR-029: the language interviews are held and the AI writes in. */
  interviewLanguage: z.enum(INTERVIEW_LANGUAGES).default("en"),
  hiringManagerIds: z.array(z.uuid()).max(20).default([]),
};

export const CreateRoleInput = z.object(roleFields);
export type CreateRoleInput = z.infer<typeof CreateRoleInput>;

export const UpdateRoleInput = z
  .object({
    title: roleFields.title,
    team: roleFields.team,
    seniority: roleFields.seniority,
    employmentType: roleFields.employmentType,
    locationType: roleFields.locationType,
    salaryRange: roleFields.salaryRange,
    description: text(20_000),
    status: JobRoleStatus,
    interviewLanguage: z.enum(INTERVIEW_LANGUAGES),
    hiringManagerIds: z.array(z.uuid()).max(20),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateRoleInput = z.infer<typeof UpdateRoleInput>;

/** Roles list filters (Roles screen tabs and search, Req 2.3). */
export const RoleListQuery = z.object({
  status: JobRoleStatus.optional(),
  q: z.string().trim().max(120).optional(),
});
export type RoleListQuery = z.infer<typeof RoleListQuery>;

export const RequirementPriority = z.enum(REQUIREMENT_PRIORITIES);

/** The full ordered list. Items with an `id` keep it (citable later); new items get one. */
export const ReplaceRequirementsInput = z.object({
  requirements: z
    .array(
      z.object({
        id: z.uuid().optional(),
        text: text(300).min(1, "Write the requirement"),
        priority: RequirementPriority,
      }),
    )
    .max(60)
    .refine((list) => {
      const ids = list.map((r) => r.id).filter(Boolean);
      return new Set(ids).size === ids.length;
    }, "Each requirement can appear only once"),
});
export type ReplaceRequirementsInput = z.infer<typeof ReplaceRequirementsInput>;

const anchor = text(600).min(1, "Describe this level");

export const CompetencyInput = z.object({
  name: text(100).min(2, "Name the competency"),
  description: text(1_000).default(""),
  indicators: z.array(text(300).min(1)).max(10).default([]),
  anchors: z.object(
    Object.fromEntries(ANCHOR_LEVELS.map((l) => [l, anchor])) as Record<
      (typeof ANCHOR_LEVELS)[number],
      typeof anchor
    >,
  ),
  defaultWeight: z.number().int().min(1).max(10).default(1),
  /**
   * Sources kept when an AI draft is edited (Req 5.3). The service keeps only those that still
   * point at this role's requirements or inside its job description.
   */
  sources: z
    .array(
      z.union([
        z.strictObject({ kind: z.literal("requirement"), requirementId: z.uuid() }),
        z
          .strictObject({
            kind: z.literal("job_description"),
            charStart: z.number().int().min(0),
            charEnd: z.number().int().min(1),
          })
          .refine((s) => s.charEnd > s.charStart, "charEnd must be after charStart"),
      ]),
    )
    .max(10)
    .default([]),
});
export type CompetencyInput = z.infer<typeof CompetencyInput>;

export const DraftRubricWithAiInput = z.strictObject({
  /** One per click, so a retry after a failure starts a new run and a double click doesn't. */
  requestId: z.uuid(),
});
export type DraftRubricWithAiInput = z.infer<typeof DraftRubricWithAiInput>;

export const SaveRubricInput = z.object({
  competencies: z
    .array(CompetencyInput)
    .max(20)
    .refine(
      (list) => new Set(list.map((c) => c.name.toLowerCase())).size === list.length,
      "Competency names must be unique",
    ),
});
export type SaveRubricInput = z.infer<typeof SaveRubricInput>;

export const StageKind = z.enum(STAGE_KINDS);

export const ReplaceStagesInput = z.object({
  stages: z
    .array(
      z.object({
        id: z.uuid().optional(),
        key: z
          .string()
          .regex(/^[a-z][a-z0-9_]{1,39}$/, "Use lowercase letters, digits and underscores"),
        label: text(40).min(1),
        kind: StageKind,
      }),
    )
    .min(2)
    .max(20)
    .refine((s) => new Set(s.map((x) => x.key)).size === s.length, "Stage keys must be unique")
    .refine((s) => s.some((x) => x.kind === "active"), "Keep at least one active stage"),
});
export type ReplaceStagesInput = z.infer<typeof ReplaceStagesInput>;
