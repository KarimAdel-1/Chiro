import { z } from "zod";
import { WeakSpot } from "../live";

/**
 * Practice interview HTTP contracts (spec 06 Req 30–34). No field accepts a candidate, a document
 * or a file: personas are fictional and synthetic (D17).
 */

export const StartPracticeBody = z.strictObject({
  roleId: z.uuid(),
  personaId: z.uuid(),
  weakSpots: z.array(WeakSpot).max(4),
});
export type StartPracticeBody = z.infer<typeof StartPracticeBody>;

export const PersonaListQuery = z.strictObject({ roleId: z.uuid() });
export type PersonaListQuery = z.infer<typeof PersonaListQuery>;

export const CreatePersonaBody = z.strictObject({
  roleId: z.uuid(),
  seniority: z.enum(["junior", "mid", "senior", "lead"]),
});
export type CreatePersonaBody = z.infer<typeof CreatePersonaBody>;

/** A persona as the setup screen shows it. Always "Simulated candidate" in the UI. */
export const PersonaView = z.strictObject({
  id: z.uuid(),
  roleId: z.uuid(),
  name: z.string(),
  seniority: z.string(),
  background: z.string(),
  strengths: z.array(z.string()),
  gaps: z.array(z.string()),
  origin: z.enum(["seed", "generated"]),
});
export type PersonaView = z.infer<typeof PersonaView>;

export const PracticeSessionView = z.strictObject({
  id: z.uuid(),
  roleId: z.uuid(),
  roleTitle: z.string(),
  persona: PersonaView,
  weakSpots: z.array(WeakSpot),
  status: z.enum(["in_progress", "syncing", "completed", "failed"]),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  limitSeconds: z.int(),
  transcript: z
    .array(
      z.strictObject({
        id: z.uuid(),
        speaker: z.enum(["interviewer", "candidate"]),
        startMs: z.int(),
        text: z.string().nullable(),
        scripted: z.boolean(),
      }),
    )
    .max(2_000),
  review: z.enum(["unavailable", "pending", "ready"]),
});
export type PracticeSessionView = z.infer<typeof PracticeSessionView>;
