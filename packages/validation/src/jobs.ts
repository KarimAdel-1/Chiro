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

/**
 * Queue settings (pg-boss `createQueue` options). pg-boss keeps whatever the FIRST
 * `createQueue` call set (`ON CONFLICT DO NOTHING`), and both the web app and the worker create
 * the queues, so both must pass exactly these values.
 */
export const JOB_QUEUE_OPTIONS = {
  "cv.extract": { retryLimit: 3, retryDelay: 30, retryBackoff: true, expireInSeconds: 300 },
  "cv.parse": { retryLimit: 3, retryDelay: 60, retryBackoff: true, expireInSeconds: 600 },
} as const satisfies Record<
  JobName,
  { retryLimit: number; retryDelay: number; retryBackoff: boolean; expireInSeconds: number }
>;
