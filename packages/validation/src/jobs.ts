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
  // Spec 06: recordings, sessions, retention and practice. IDs only.
  /** Verify a channel's uploaded chunks and compose the full recording (Req 11). */
  mediaFinalize: "media.finalize",
  /** Move a synced session to completed or failed (Req 25). */
  sessionFinalize: "session.finalize",
  /** Every 5 minutes: abandoned sessions, the 7-day limit, open live runs. */
  sessionSweep: "session.sweep",
  /** Daily: delete recordings past retention (Req 28.1). */
  recordingRetention: "recording.retention",
  /** Daily: blank transcript, claim and note text past retention (Req 28.2). */
  transcriptRetention: "transcript.retention",
  /** Daily: delete practice sessions past their expiry (Req 33.3). */
  practicePurge: "practice.purge",
  /** Daily: delete expired term explanations (Req 22). */
  termCachePurge: "term_cache.purge",
  /** Spec 03 D15: start the post-interview analysis of a completed session, once. */
  assessmentStart: "assessment.start",
  /** ADR-032: transcribe a completed session's recording again, then start the analysis. */
  transcriptFinal: "transcript.final",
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

export const SessionJobPayload = z.strictObject({
  workspaceId: z.uuid(),
  sessionId: z.uuid(),
});
export type SessionJobPayload = z.infer<typeof SessionJobPayload>;

export const MediaJobPayload = z.strictObject({
  workspaceId: z.uuid(),
  mediaAssetId: z.uuid(),
});
export type MediaJobPayload = z.infer<typeof MediaJobPayload>;

/** Scheduled sweeps carry nothing: they find their own rows, workspace by workspace. */
export const SweepJobPayload = z.strictObject({});
export type SweepJobPayload = z.infer<typeof SweepJobPayload>;

export const JOB_PAYLOADS = {
  "cv.extract.failed": DocumentJobPayload,
  "cv.extract": DocumentJobPayload,
  "cv.parse": DocumentJobPayload,
  "candidate.files.delete": CandidateJobPayload,
  "ai.workflow.run.failed": WorkflowJobPayload,
  "ai.workflow.run": WorkflowJobPayload,
  "interview.prep.start": InterviewJobPayload,
  "media.finalize": MediaJobPayload,
  "session.finalize": SessionJobPayload,
  "session.sweep": SweepJobPayload,
  "recording.retention": SweepJobPayload,
  "transcript.retention": SweepJobPayload,
  "practice.purge": SweepJobPayload,
  "term_cache.purge": SweepJobPayload,
  "assessment.start": SessionJobPayload,
  "transcript.final": SessionJobPayload,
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

const SWEEP = {
  retryLimit: 2,
  retryDelay: 60,
  retryBackoff: true,
  expireInSeconds: 900,
  retentionSeconds: DAY,
} as const;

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
  // Spec 06. Finalize retries cover slow storage; sweeps are idempotent and rerun on schedule.
  "media.finalize": {
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 900,
    retentionSeconds: 14 * DAY,
  },
  "session.finalize": {
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 300,
    retentionSeconds: 14 * DAY,
  },
  "session.sweep": SWEEP,
  "recording.retention": SWEEP,
  "transcript.retention": SWEEP,
  "practice.purge": SWEEP,
  "term_cache.purge": SWEEP,
  // Spec 03: like `interview.prep.start`; waits in the queue while AI is off.
  "assessment.start": {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    retentionSeconds: 30 * DAY,
  },
  // One retry: the handler always starts the analysis itself, so a crash only delays it.
  "transcript.final": {
    retryLimit: 1,
    retryDelay: 60,
    retryBackoff: false,
    expireInSeconds: 2_700,
    retentionSeconds: 7 * DAY,
  },
} as const satisfies Record<JobName, QueueSettings>;
