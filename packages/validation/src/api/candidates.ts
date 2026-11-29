import { z } from "zod";

/** API contracts for candidates, applications, stage moves and notes (spec 04, Req 6–11). */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

const httpUrl = z
  .string()
  .trim()
  .max(500)
  .pipe(z.url({ protocol: /^https?$/, error: "Use an http(s) link" }));

/** Only what the workflow needs. No demographic fields, ever (FR-301, Req 6.1). */
const candidateFields = {
  fullName: z.string().trim().min(2, "Use at least 2 characters").max(120),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email("Enter a valid email address"))
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  phone: optionalText(40),
  location: optionalText(120),
  links: z.array(httpUrl).max(5).default([]),
  source: optionalText(60),
  availability: optionalText(120),
};

export const CreateCandidateInput = z.object({
  ...candidateFields,
  /** Optionally apply the new candidate to a role in the same step. */
  roleId: z.uuid().optional(),
});
export type CreateCandidateInput = z.infer<typeof CreateCandidateInput>;

export const UpdateCandidateInput = z
  .object({ ...candidateFields, links: z.array(httpUrl).max(5) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateCandidateInput = z.infer<typeof UpdateCandidateInput>;

export const CandidateListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  role: z.uuid().optional(),
  stage: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,39}$/)
    .optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  /** Spec 03 Req 6.6: people may sort by the confirmed score (never a ranking by the product). */
  sort: z.enum(["recent", "score"]).optional(),
  /** The list (paged) or the pipeline board (every application of the visible roles). */
  view: z.enum(["list", "board"]).optional(),
});
export type CandidateListQuery = z.infer<typeof CandidateListQuery>;

export const CreateApplicationInput = z.object({
  candidateId: z.uuid(),
  roleId: z.uuid(),
});
export type CreateApplicationInput = z.infer<typeof CreateApplicationInput>;

export const MoveStageInput = z.object({
  toStageId: z.uuid(),
  note: optionalText(500),
});
export type MoveStageInput = z.infer<typeof MoveStageInput>;

export const AddNoteInput = z.object({
  body: z.string().trim().min(1, "Write a note").max(2_000),
});
export type AddNoteInput = z.infer<typeof AddNoteInput>;

/* ------------------------------------------------------------------ Parsed CV profile (Req 8) */

const cvSource = z
  .object({
    kind: z.literal("cv"),
    charStart: z.number().int().min(0),
    charEnd: z.number().int().min(1),
    quote: z.string().min(1).max(2_000),
  })
  .refine((s) => s.charEnd > s.charStart, "charEnd must be after charStart");

const addedSource = z.object({ kind: z.literal("added"), by: z.uuid() });

/** Profile fact IDs (`f_` + at least 8 lower-case letters or digits). Plans cite facts by it. */
export const ProfileFactId = z.string().regex(/^f_[a-z0-9]{8,}$/);

/** A single profile fact. Every fact either points at its span in the CV or says who added it. */
export const ProfileFact = z.object({
  id: ProfileFactId,
  text: z.string().trim().min(1).max(2_000),
  source: z.union([cvSource, addedSource]),
});
export type ProfileFact = z.infer<typeof ProfileFact>;

const yearMonth = z.string().regex(/^\d{4}(-(0[1-9]|1[0-2]))?$/, "Use YYYY or YYYY-MM");

export const CandidateProfileData = z.object({
  headline: ProfileFact.optional(),
  summary: ProfileFact.optional(),
  skills: z.array(ProfileFact).max(80).default([]),
  experience: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        company: ProfileFact,
        title: ProfileFact,
        start: yearMonth.optional(),
        end: z.union([z.literal("present"), yearMonth]).optional(),
        points: z.array(ProfileFact).max(20).default([]),
      }),
    )
    .max(30)
    .default([]),
  education: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        institution: ProfileFact,
        qualification: ProfileFact.optional(),
        end: yearMonth.optional(),
      }),
    )
    .max(15)
    .default([]),
  /** CV statements worth verifying in the interview (spec.md §4 C). */
  claims: z.array(ProfileFact).max(30).default([]),
});
export type CandidateProfileData = z.infer<typeof CandidateProfileData>;

/**
 * A recruiter's reviewed profile (Req 8.8): stored as a new version. `basedOnVersion` is the
 * version they edited, so a save over someone else's newer version is refused.
 */
export const ReviewProfileInput = z.strictObject({
  basedOnVersion: z.number().int().min(1),
  profile: CandidateProfileData,
});
export type ReviewProfileInput = z.infer<typeof ReviewProfileInput>;
