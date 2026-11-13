import { z } from "zod";

/**
 * Background job contract shared by the web app (producer) and the worker (consumer).
 * Payloads carry IDs only: no CV text, transcript or other candidate content goes into the queue.
 */
export const JOBS = {
  cvExtract: "cv.extract",
  cvParse: "cv.parse",
} as const;

export type JobName = (typeof JOBS)[keyof typeof JOBS];

export const JOB_NAMES: readonly JobName[] = Object.values(JOBS);

export const DocumentJobPayload = z.strictObject({
  workspaceId: z.uuid(),
  documentId: z.uuid(),
});
export type DocumentJobPayload = z.infer<typeof DocumentJobPayload>;

export const JOB_PAYLOADS = {
  "cv.extract": DocumentJobPayload,
  "cv.parse": DocumentJobPayload,
} as const satisfies Record<JobName, z.ZodType>;

export type JobPayload<N extends JobName> = z.infer<(typeof JOB_PAYLOADS)[N]>;
