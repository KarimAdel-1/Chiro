import { z } from "zod";

/**
 * Background job contract shared by the web app (producer) and the worker (consumer).
 * Payloads carry IDs only: no CV text, transcript or other candidate content goes into the queue.
 */
export const JOBS = {
  /** Dead letter queue of `cv.extract`: attempts that crashed or timed out on the last retry. */
  cvExtractFailed: "cv.extract.failed",
  cvExtract: "cv.extract",
  cvParse: "cv.parse",
  /** Delete a deleted candidate's stored files (Req 6.4), retried until storage answers. */
  candidateFilesDelete: "candidate.files.delete",
  /** Dead letter queue of `ai.workflow.run`: the run is marked failed so its budget is released. */
  aiWorkflowRunFailed: "ai.workflow.run.failed",
  /** Run or resume one AI workflow (spec 02 Req 7). A retry resumes from the last checkpoint. */
  aiWorkflowRun: "ai.workflow.run",
  /** Start the `interview.prep` workflow for a newly scheduled interview (spec 05 Req 4.1). */
  interviewPrepStart: "interview.prep.start",
} as const;

export type JobName = (typeof JOBS)[keyof typeof JOBS];

/** Creation order matters: a dead letter queue must exist before the queue that uses it. */
export const JOB_NAMES: readonly JobName[] = Object.values(JOBS);

export const DocumentJobPayload = z.strictObject({
  workspaceId: z.uuid(),
  documentId: z.uuid(),
});
export type DocumentJobPayload = z.infer<typeof DocumentJobPayload>;

export const CandidateJobPayload = z.strictObject({
  workspaceId: z.uuid(),
  candidateId: z.uuid(),
});
export type CandidateJobPayload = z.infer<typeof CandidateJobPayload>;

export const WorkflowJobPayload = z.strictObject({
  workspaceId: z.uuid(),
  runId: z.uuid(),
});
export type WorkflowJobPayload = z.infer<typeof WorkflowJobPayload>;

export const InterviewJobPayload = z.strictObject({
  workspaceId: z.uuid(),
  interviewId: z.uuid(),
});
export type InterviewJobPayload = z.infer<typeof InterviewJobPayload>;

export const JOB_PAYLOADS = {
  "cv.extract.failed": DocumentJobPayload,
  "cv.extract": DocumentJobPayload,
  "cv.parse": DocumentJobPayload,
  "candidate.files.delete": CandidateJobPayload,
  "ai.workflow.run.failed": WorkflowJobPayload,
  "ai.workflow.run": WorkflowJobPayload,
  "interview.prep.start": InterviewJobPayload,
} as const satisfies Record<JobName, z.ZodType>;

export type JobPayload<N extends JobName> = z.infer<(typeof JOB_PAYLOADS)[N]>;

const DAY = 24 * 60 * 60;

type QueueSettings = {
  retryLimit: number;
  retryDelay: number;
  retryBackoff: boolean;
  expireInSeconds: number;
  /** How long a job may wait to be picked up before pg-boss deletes it. */
  retentionSeconds: number;
  deadLetter?: JobName;
};

/**
 * Queue settings. pg-boss's `createQueue` keeps the FIRST caller's settings
 * (`ON CONFLICT DO NOTHING`), so the worker also applies these with `updateQueue` at startup;
 * that way a queue created by an older version gets the current values.
 */
export const JOB_QUEUE_OPTIONS = {
  "cv.extract.failed": {
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 60,
    retentionSeconds: 14 * DAY,
  },
  "cv.extract": {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 300,
    retentionSeconds: 14 * DAY,
    deadLetter: "cv.extract.failed",
  },
  // No consumer until spec 04 task 12 (AI parsing): keep waiting jobs well past then.
  "cv.parse": {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    retentionSeconds: 90 * DAY,
  },
  "candidate.files.delete": {
    retryLimit: 10,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 300,
    retentionSeconds: 30 * DAY,
  },
  "ai.workflow.run.failed": {
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 60,
    retentionSeconds: 7 * DAY,
  },
  // Few retries: each one resumes from the last checkpoint, so completed nodes aren't paid twice.
  "ai.workflow.run": {
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 1_800,
    retentionSeconds: 7 * DAY,
    deadLetter: "ai.workflow.run.failed",
  },
  // Like `cv.parse`: no consumer until spec 05 task 7, so waiting jobs are kept well past then.
  "interview.prep.start": {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    retentionSeconds: 90 * DAY,
  },
} as const satisfies Record<JobName, QueueSettings>;
