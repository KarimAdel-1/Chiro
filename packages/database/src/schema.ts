import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  POLICY_RESULTS,
  RATING_LEVELS,
  type KnockOutFlag,
  type ScoreLine,
  JOB_ROLE_STATUSES,
  PLAN_MIX_TECHNICAL_DEFAULT,
  PLAN_QUESTION_COUNT_DEFAULT,
  REQUIREMENT_PRIORITIES,
  ROLES,
  STAGE_KINDS,
  type AnchorLevel,
} from "@ii/shared";
import {
  INTERVIEW_STATUSES,
  PLAN_ITEM_ORIGINS,
  PLAN_QUESTION_KINDS,
  PLAN_TARGET_TYPES,
  type CarryOverItem,
  type CoverageEntry,
  type KeyPoint,
  type PlanClaim,
  type PlanGap,
  type PlanGeneration,
  type SourceRef,
  CAPTURE_MODES,
  CHANNELS,
  CLAIM_KINDS,
  COVERAGE_TARGET_TYPES,
  SESSION_EVENT_TYPES,
  SESSION_KINDS,
  SESSION_STATUSES,
  SPEAKER_ROLES,
  SUGGESTION_ORIGINS,
  SUGGESTION_STATUSES,
  SUGGESTION_TYPES,
  type LiveKeyPoint,
  type LiveSourceRef,
  type WeakSpot,
  ANSWER_VERDICTS,
  CV_CHECK_RESULTS,
  REPORT_STATUSES,
  type CriticIssue,
  type Evidence,
  type PolicyKnockOut,
  type PolicyLanguage,
  type PolicyRule,
  type RatingEvidence,
  type ReportSections,
} from "@ii/validation";

/**
 * Phase 0 schema (design.md "Data model").
 * Tenant-owned tables carry workspace_id and are protected by RLS (see migrations/*_rls.sql).
 */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const memberRole = pgEnum("member_role", ROLES);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authProviderId: text("auth_provider_id").notNull().unique(),
    email: text("email").notNull().unique(),
    displayName: text("display_name"),
    ...timestamps,
  },
  (t) => [check("users_email_lowercase", sql`${t.email} = lower(${t.email})`)],
);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  plan: text("plan").notNull().default("free"),
  ...timestamps,
});

export const workspaceMemberships = pgTable(
  "workspace_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole("role").notNull(),
    ...timestamps,
  },
  (t) => [
    unique("workspace_memberships_workspace_user").on(t.workspaceId, t.userId),
    // Target for composite foreign keys from later tenant-owned tables.
    unique("workspace_memberships_workspace_id_id").on(t.workspaceId, t.id),
    index("workspace_memberships_user_idx").on(t.userId),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: memberRole("role").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: uuid("accepted_by").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("invitations_email_lowercase", sql`${t.email} = lower(${t.email})`),
    index("invitations_pending_idx")
      .on(t.workspaceId, t.email)
      .where(sql`${t.acceptedAt} IS NULL AND ${t.revokedAt} IS NULL`),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: uuid("resource_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_events_workspace_created_idx").on(t.workspaceId, t.createdAt.desc(), t.id.desc()),
  ],
);

export type User = typeof users.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type WorkspaceMembership = typeof workspaceMemberships.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;

/* =============================================================================================
 * Phase 1: roles, rubrics, candidates, pipeline (spec 04, design.md "Data model").
 * Every table is tenant-owned. Children reference their parent's (workspace_id, id), so a row
 * can never point into another workspace (Req 9.3, 14.1). RLS policies, grants and the rubric
 * lock triggers are in the migration after the generated one.
 * ===========================================================================================*/

const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });

export const stageKind = pgEnum("stage_kind", STAGE_KINDS);
export const jobRoleStatus = pgEnum("job_role_status", JOB_ROLE_STATUSES);
export const requirementPriority = pgEnum("requirement_priority", REQUIREMENT_PRIORITIES);
export const rubricVersionStatus = pgEnum("rubric_version_status", ["draft", "published"]);
export const rubricOrigin = pgEnum("rubric_origin", ["manual", "ai", "copy"]);
export const documentKind = pgEnum("document_kind", ["cv"]);
export const documentStatus = pgEnum("document_status", [
  "uploaded",
  "extracting",
  "extracted",
  "extraction_failed",
]);
export const profileOrigin = pgEnum("profile_origin", ["ai", "reviewed", "seed"]);

/** Configurable per workspace (Req 10.1). Archived instead of deleted, so history stays valid. */
export const pipelineStages = pgTable(
  "pipeline_stages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    position: integer("position").notNull(),
    kind: stageKind("kind").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("pipeline_stages_workspace_id_id").on(t.workspaceId, t.id),
    unique("pipeline_stages_workspace_key").on(t.workspaceId, t.key),
    index("pipeline_stages_workspace_position_idx").on(t.workspaceId, t.position),
  ],
);

export const jobRoles = pgTable(
  "job_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    title: text("title").notNull(),
    team: text("team"),
    seniority: text("seniority"),
    employmentType: text("employment_type"),
    locationType: text("location_type"),
    salaryRange: text("salary_range"),
    description: text("description").notNull().default(""),
    /** The language interviews are held and the AI writes in (ADR-029); screens stay English. */
    interviewLanguage: text("interview_language").notNull().default("en"),
    status: jobRoleStatus("status").notNull().default("draft"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    unique("job_roles_workspace_id_id").on(t.workspaceId, t.id),
    index("job_roles_workspace_status_idx").on(t.workspaceId, t.status),
    check(
      "job_roles_interview_language_check",
      sql`${t.interviewLanguage} IN ('en', 'ar', 'es', 'fr', 'de', 'pt', 'it', 'nl')`,
    ),
  ],
);

/** Hiring managers assigned to a role (spec 04 D3). Removing the member removes the assignment. */
export const jobRoleHiringManagers = pgTable(
  "job_role_hiring_managers",
  {
    workspaceId: workspaceId(),
    jobRoleId: uuid("job_role_id").notNull(),
    userId: uuid("user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "job_role_hiring_managers_pk", columns: [t.jobRoleId, t.userId] }),
    foreignKey({
      name: "job_role_hiring_managers_role_fk",
      columns: [t.workspaceId, t.jobRoleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "job_role_hiring_managers_member_fk",
      columns: [t.workspaceId, t.userId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.userId],
    }).onDelete("cascade"),
    index("job_role_hiring_managers_user_idx").on(t.workspaceId, t.userId),
  ],
);

export const jobRequirements = pgTable(
  "job_requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    jobRoleId: uuid("job_role_id").notNull(),
    text: text("text").notNull(),
    priority: requirementPriority("priority").notNull(),
    position: integer("position").notNull(),
    ...timestamps,
  },
  (t) => [
    unique("job_requirements_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "job_requirements_role_fk",
      columns: [t.workspaceId, t.jobRoleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
    index("job_requirements_role_idx").on(t.workspaceId, t.jobRoleId, t.position),
  ],
);

export const rubricVersions = pgTable(
  "rubric_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    jobRoleId: uuid("job_role_id").notNull(),
    version: integer("version").notNull(),
    status: rubricVersionStatus("status").notNull().default("draft"),
    origin: rubricOrigin("origin").notNull().default("manual"),
    /** Set when an interview first uses this version (Phase 2). Immutable after that (Req 4.3). */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("rubric_versions_workspace_id_id").on(t.workspaceId, t.id),
    unique("rubric_versions_role_version").on(t.jobRoleId, t.version),
    foreignKey({
      name: "rubric_versions_role_fk",
      columns: [t.workspaceId, t.jobRoleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
  ],
);

export type CompetencySource =
  | { kind: "requirement"; requirementId: string }
  | { kind: "job_description"; charStart: number; charEnd: number };

export const rubricCompetencies = pgTable(
  "rubric_competencies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    rubricVersionId: uuid("rubric_version_id").notNull(),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    indicators: jsonb("indicators").$type<string[]>().notNull().default([]),
    anchors: jsonb("anchors").$type<Record<AnchorLevel, string>>().notNull(),
    defaultWeight: integer("default_weight").notNull().default(1),
    /** AI drafts cite where each competency came from (Req 5.3). */
    sources: jsonb("sources").$type<CompetencySource[]>().notNull().default([]),
    ...timestamps,
  },
  (t) => [
    unique("rubric_competencies_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "rubric_competencies_version_fk",
      columns: [t.workspaceId, t.rubricVersionId],
      foreignColumns: [rubricVersions.workspaceId, rubricVersions.id],
    }).onDelete("cascade"),
    check("rubric_competencies_weight_positive", sql`${t.defaultWeight} > 0`),
    index("rubric_competencies_version_idx").on(t.workspaceId, t.rubricVersionId, t.position),
  ],
);

/** Only what the workflow needs; no demographic fields (FR-301, Req 6.1). */
export const candidates = pgTable(
  "candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    fullName: text("full_name").notNull(),
    email: text("email"),
    phone: text("phone"),
    location: text("location"),
    links: jsonb("links").$type<string[]>().notNull().default([]),
    source: text("source"),
    availability: text("availability"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    unique("candidates_workspace_id_id").on(t.workspaceId, t.id),
    check("candidates_email_lowercase", sql`${t.email} IS NULL OR ${t.email} = lower(${t.email})`),
    index("candidates_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
  ],
);

export const candidateDocuments = pgTable(
  "candidate_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    candidateId: uuid("candidate_id").notNull(),
    kind: documentKind("kind").notNull().default("cv"),
    /** Never sent to the browser; files are reached through signed URLs only. */
    storageKey: text("storage_key").notNull(),
    mime: text("mime").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    originalName: text("original_name").notNull(),
    status: documentStatus("status").notNull().default("uploaded"),
    /** Normalised plain text; profile spans point into exactly this string (Req 8.5). */
    extractedText: text("extracted_text"),
    /** Where `extracted_text` came from (spec 04 Req 15): the file's text layer or OCR. */
    textSource: text("text_source"),
    /** The quality check of the extracted text (Req 15.1): `{ ok, reasons, pages, … }`. */
    textQuality: jsonb("text_quality"),
    errorCode: text("error_code"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    unique("candidate_documents_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "candidate_documents_candidate_fk",
      columns: [t.workspaceId, t.candidateId],
      foreignColumns: [candidates.workspaceId, candidates.id],
    }).onDelete("cascade"),
    index("candidate_documents_candidate_idx").on(t.workspaceId, t.candidateId, t.createdAt),
    index("candidate_documents_sha_idx").on(t.workspaceId, t.sha256),
    check(
      "candidate_documents_text_source_check",
      sql`${t.textSource} IS NULL OR ${t.textSource} IN ('extracted', 'ocr')`,
    ),
  ],
);

export const candidateProfiles = pgTable(
  "candidate_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    candidateId: uuid("candidate_id").notNull(),
    documentId: uuid("document_id"),
    version: integer("version").notNull(),
    origin: profileOrigin("origin").notNull(),
    /** CandidateProfileData (packages/validation), validated before every write. */
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    /** Which agent/prompt/model produced an AI profile (spec 02 Req 4.3). */
    parser: jsonb("parser").$type<Record<string, unknown>>(),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("candidate_profiles_candidate_version").on(t.candidateId, t.version),
    // Target for `interview_plans.profile_id` (spec 05, migration 0012). Additive.
    unique("candidate_profiles_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "candidate_profiles_candidate_fk",
      columns: [t.workspaceId, t.candidateId],
      foreignColumns: [candidates.workspaceId, candidates.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "candidate_profiles_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [candidateDocuments.workspaceId, candidateDocuments.id],
    }).onDelete("cascade"),
  ],
);

export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    candidateId: uuid("candidate_id").notNull(),
    jobRoleId: uuid("job_role_id").notNull(),
    stageId: uuid("stage_id").notNull(),
    stageChangedAt: timestamp("stage_changed_at", { withTimezone: true }).notNull().defaultNow(),
    stageChangedBy: uuid("stage_changed_by")
      .notNull()
      .references(() => users.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    unique("applications_workspace_id_id").on(t.workspaceId, t.id),
    unique("applications_candidate_role").on(t.workspaceId, t.candidateId, t.jobRoleId),
    foreignKey({
      name: "applications_candidate_fk",
      columns: [t.workspaceId, t.candidateId],
      foreignColumns: [candidates.workspaceId, candidates.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "applications_role_fk",
      columns: [t.workspaceId, t.jobRoleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
    // Restrict: a stage that applications are in can't be removed (Req 10.6).
    foreignKey({
      name: "applications_stage_fk",
      columns: [t.workspaceId, t.stageId],
      foreignColumns: [pipelineStages.workspaceId, pipelineStages.id],
    }).onDelete("restrict"),
    index("applications_role_stage_idx").on(t.workspaceId, t.jobRoleId, t.stageId),
    index("applications_candidate_idx").on(t.workspaceId, t.candidateId),
  ],
);

/** Append-only history of human stage moves (FR-305, Req 10.2). */
export const stageChanges = pgTable(
  "stage_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    applicationId: uuid("application_id").notNull(),
    fromStageId: uuid("from_stage_id"),
    toStageId: uuid("to_stage_id").notNull(),
    changedBy: uuid("changed_by")
      .notNull()
      .references(() => users.id),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "stage_changes_application_fk",
      columns: [t.workspaceId, t.applicationId],
      foreignColumns: [applications.workspaceId, applications.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "stage_changes_from_fk",
      columns: [t.workspaceId, t.fromStageId],
      foreignColumns: [pipelineStages.workspaceId, pipelineStages.id],
    }),
    foreignKey({
      name: "stage_changes_to_fk",
      columns: [t.workspaceId, t.toStageId],
      foreignColumns: [pipelineStages.workspaceId, pipelineStages.id],
    }),
    check("stage_changes_note_length", sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
    index("stage_changes_application_idx").on(t.workspaceId, t.applicationId, t.createdAt),
  ],
);

export const applicationNotes = pgTable(
  "application_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    applicationId: uuid("application_id").notNull(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "application_notes_application_fk",
      columns: [t.workspaceId, t.applicationId],
      foreignColumns: [applications.workspaceId, applications.id],
    }).onDelete("cascade"),
    check("application_notes_body_length", sql`char_length(${t.body}) BETWEEN 1 AND 2000`),
    index("application_notes_application_idx").on(t.workspaceId, t.applicationId, t.createdAt),
  ],
);

export type PipelineStage = typeof pipelineStages.$inferSelect;
export type JobRole = typeof jobRoles.$inferSelect;
export type JobRequirement = typeof jobRequirements.$inferSelect;
export type RubricVersion = typeof rubricVersions.$inferSelect;
export type RubricCompetency = typeof rubricCompetencies.$inferSelect;
export type Candidate = typeof candidates.$inferSelect;
export type CandidateDocument = typeof candidateDocuments.$inferSelect;
export type CandidateProfile = typeof candidateProfiles.$inferSelect;
export type Application = typeof applications.$inferSelect;
export type StageChange = typeof stageChanges.$inferSelect;
export type ApplicationNote = typeof applicationNotes.$inferSelect;

/* =============================================================================================
 * Spec 02 (AI engine), design.md "Data model". Every table is tenant-owned with RLS (policies,
 * grants and the pgvector columns are in the migration after the generated one).
 * The `embedding` columns only exist where the `vector` extension is installed (docker/pg17 in
 * dev, CI and production); the embedded test server has no pgvector (decisions.md ADR-022).
 * ===========================================================================================*/

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
const usd = (name: string) => numeric(name, { precision: 12, scale: 6, mode: "number" });

export const WORKFLOW_RUN_STATUSES = [
  "queued",
  "running",
  "awaiting_human",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export const workflowRunStatus = pgEnum("workflow_run_status", WORKFLOW_RUN_STATUSES);
export const llmCallStatus = pgEnum("llm_call_status", ["ok", "error"]);
export const kbDocumentKind = pgEnum("kb_document_kind", [
  "question_bank",
  "guideline",
  "job_description",
  "tech_stack",
  "other",
]);
export const kbDocumentStatus = pgEnum("kb_document_status", [
  "pending",
  "ingesting",
  "ready",
  "failed",
]);

/** One row per workflow execution (Req 7.1). `input_ref` holds IDs only, never content. */
export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    type: text("type").notNull(),
    status: workflowRunStatus("status").notNull().default("queued"),
    idempotencyKey: text("idempotency_key").notNull(),
    inputRef: jsonb("input_ref").$type<Record<string, unknown>>().notNull().default({}),
    budgetUsd: usd("budget_usd").notNull(),
    /** Held against the workspace limit while the run is active; 0 once it ends (Req 2.3, 2.5). */
    reservedCostUsd: usd("reserved_cost_usd").notNull().default(0),
    actualCostUsd: usd("actual_cost_usd").notNull().default(0),
    errorCode: text("error_code"),
    /**
     * A person's answer to an interrupt (e.g. an approval), waiting for the worker to resume the
     * graph with it. Kept here, under RLS, rather than in the job queue; cleared once consumed.
     */
    resumeValue: jsonb("resume_value").$type<unknown>(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    unique("workflow_runs_workspace_id_id").on(t.workspaceId, t.id),
    unique("workflow_runs_idempotency").on(t.workspaceId, t.type, t.idempotencyKey),
    check(
      "workflow_runs_costs_non_negative",
      sql`${t.budgetUsd} >= 0 AND ${t.reservedCostUsd} >= 0 AND ${t.actualCostUsd} >= 0`,
    ),
    index("workflow_runs_active_idx")
      .on(t.workspaceId, t.status)
      .where(sql`${t.status} IN ('queued', 'running', 'awaiting_human')`),
    index("workflow_runs_created_idx").on(t.workspaceId, t.createdAt),
  ],
);

/**
 * Usage ledger (Req 3): one row per model call, no prompt or response content. Append-only for
 * the app role (SELECT, INSERT). `workflow_run_id` is cleared, not deleted, when its run is
 * deleted, so spend stays attributable to the workspace (FK in the custom migration).
 */
export const llmUsage = pgTable(
  "llm_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    workflowRunId: uuid("workflow_run_id"),
    agentId: text("agent_id").notNull(),
    agentVersion: integer("agent_version").notNull(),
    promptId: text("prompt_id"),
    promptVersion: integer("prompt_version"),
    promptHash: text("prompt_hash"),
    tier: text("tier").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: usd("cost_usd").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    status: llmCallStatus("status").notNull(),
    errorCode: text("error_code"),
    attempt: integer("attempt").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "llm_usage_non_negative",
      sql`${t.inputTokens} >= 0 AND ${t.cachedInputTokens} >= 0 AND ${t.cacheWriteTokens} >= 0
          AND ${t.outputTokens} >= 0 AND ${t.costUsd} >= 0 AND ${t.latencyMs} >= 0 AND ${t.attempt} >= 1`,
    ),
    index("llm_usage_workspace_created_idx").on(t.workspaceId, t.createdAt),
    index("llm_usage_run_idx").on(t.workspaceId, t.workflowRunId),
  ],
);

/** Per-workspace spend and concurrency limits (Req 2.2). Config defaults apply when absent. */
export const workspaceAiLimits = pgTable(
  "workspace_ai_limits",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    dailyCostLimitUsd: usd("daily_cost_limit_usd").notNull(),
    monthlyCostLimitUsd: usd("monthly_cost_limit_usd").notNull(),
    maxConcurrentRuns: integer("max_concurrent_runs").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "workspace_ai_limits_valid",
      sql`${t.dailyCostLimitUsd} >= 0 AND ${t.monthlyCostLimitUsd} >= ${t.dailyCostLimitUsd}
          AND ${t.maxConcurrentRuns} BETWEEN 0 AND 100`,
    ),
  ],
);

/**
 * LangGraph checkpoints (Req 7.2), written by RlsCheckpointSaver through withWorkspace().
 * `thread_id` is the workflow run ID; deleting the run deletes its checkpoints. Checkpoint and
 * metadata are stored as the saver's serde output (type + bytes): they contain candidate content.
 */
export const graphCheckpoints = pgTable(
  "graph_checkpoints",
  {
    workspaceId: workspaceId(),
    threadId: uuid("thread_id").notNull(),
    checkpointNs: text("checkpoint_ns").notNull().default(""),
    checkpointId: text("checkpoint_id").notNull(),
    parentCheckpointId: text("parent_checkpoint_id"),
    checkpointType: text("checkpoint_type").notNull(),
    checkpoint: bytea("checkpoint").notNull(),
    metadataType: text("metadata_type").notNull(),
    metadata: bytea("metadata").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "graph_checkpoints_pk",
      columns: [t.workspaceId, t.threadId, t.checkpointNs, t.checkpointId],
    }),
    foreignKey({
      name: "graph_checkpoints_run_fk",
      columns: [t.workspaceId, t.threadId],
      foreignColumns: [workflowRuns.workspaceId, workflowRuns.id],
    }).onDelete("cascade"),
  ],
);

/** Pending writes of a checkpoint (LangGraph `putWrites`). */
export const graphWrites = pgTable(
  "graph_writes",
  {
    workspaceId: workspaceId(),
    threadId: uuid("thread_id").notNull(),
    checkpointNs: text("checkpoint_ns").notNull().default(""),
    checkpointId: text("checkpoint_id").notNull(),
    taskId: text("task_id").notNull(),
    idx: integer("idx").notNull(),
    channel: text("channel").notNull(),
    valueType: text("value_type").notNull(),
    value: bytea("value").notNull(),
    taskPath: text("task_path").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "graph_writes_pk",
      columns: [t.workspaceId, t.threadId, t.checkpointNs, t.checkpointId, t.taskId, t.idx],
    }),
    foreignKey({
      name: "graph_writes_run_fk",
      columns: [t.workspaceId, t.threadId],
      foreignColumns: [workflowRuns.workspaceId, workflowRuns.id],
    }).onDelete("cascade"),
  ],
);

/** Knowledge documents for RAG (Req 9.1): question banks, guidelines, job descriptions. */
export const kbDocuments = pgTable(
  "kb_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    /** Agency client (P1, FR-104). No table yet, so no FK. */
    clientOrganizationId: uuid("client_organization_id"),
    kind: kbDocumentKind("kind").notNull(),
    title: text("title").notNull(),
    /** What the document came from, e.g. "job_role:<id>" or "upload". IDs only. */
    sourceRef: text("source_ref").notNull(),
    /** Never sent to the browser (signed URLs only). */
    storageKey: text("storage_key"),
    contentHash: text("content_hash").notNull(),
    status: kbDocumentStatus("status").notNull().default("pending"),
    errorCode: text("error_code"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    unique("kb_documents_workspace_id_id").on(t.workspaceId, t.id),
    check("kb_documents_title_length", sql`char_length(${t.title}) BETWEEN 1 AND 300`),
    index("kb_documents_workspace_kind_idx").on(t.workspaceId, t.kind),
  ],
);

/** Chunks with full-text and (where pgvector exists) vector indexes (Req 9.1–9.3). */
export const kbChunks = pgTable(
  "kb_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    documentId: uuid("document_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    text: text("text").notNull(),
    tsv: tsvector("tsv").generatedAlwaysAs(sql`to_tsvector('english'::regconfig, "text")`),
    /** { page?, heading?, charStart, charEnd } into the document's extracted text. */
    sourceLocation: jsonb("source_location").$type<Record<string, unknown>>().notNull(),
    contentHash: text("content_hash").notNull(),
    // `embedding vector(1536)` is added by migration 0009 where pgvector exists, and read and
    // written with raw SQL in repositories/kb.ts. It's not declared here, because Drizzle names
    // every declared column in its INSERT and SELECT statements (ADR-022).
    embeddingModel: text("embedding_model"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("kb_chunks_workspace_id_id").on(t.workspaceId, t.id),
    unique("kb_chunks_document_ordinal").on(t.documentId, t.ordinal),
    foreignKey({
      name: "kb_chunks_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [kbDocuments.workspaceId, kbDocuments.id],
    }).onDelete("cascade"),
    index("kb_chunks_document_idx").on(t.workspaceId, t.documentId),
    index("kb_chunks_tsv_idx").using("gin", t.tsv),
  ],
);

/**
 * Embedding cache by content hash + model (Req 9.6). Scoped per workspace (stricter than the
 * first design, which shared it): embeddings are derived from tenant text, so they follow the
 * workspace's RLS and deletion. Entries no chunk uses any more are purged with their document.
 */
export const embeddingCache = pgTable(
  "embedding_cache",
  {
    workspaceId: workspaceId(),
    contentHash: text("content_hash").notNull(),
    embeddingModel: text("embedding_model").notNull(),
    // `embedding vector(1536) NOT NULL`: added by migration 0009 (see kbChunks).
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "embedding_cache_pk",
      columns: [t.workspaceId, t.contentHash, t.embeddingModel],
    }),
  ],
);

/* =============================================================================================
 * Phase 2: interview prep (spec 05, design.md "Data model"). Every table is tenant-owned with
 * composite foreign keys on the workspace. Parent FKs are NO ACTION unless they cascade, so a
 * workspace delete can remove rows in any order (Req 12.7). RLS, grants, the profile FK
 * (`on delete set null (profile_id)`), the `interviews_guard` and rubric-lock triggers and the
 * round-type backfill are in the custom part of migration 0012.
 * ===========================================================================================*/

export const interviewStatus = pgEnum("interview_status", INTERVIEW_STATUSES);
export const planItemOrigin = pgEnum("plan_item_origin", PLAN_ITEM_ORIGINS);
export const planQuestionKind = pgEnum("plan_question_kind", PLAN_QUESTION_KINDS);
export const planTargetType = pgEnum("plan_target_type", PLAN_TARGET_TYPES);

/** Round types are workspace rows (D1). Archived instead of deleted, like pipeline stages. */
export const interviewRoundTypes = pgTable(
  "interview_round_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    defaultDurationMin: integer("default_duration_min").notNull(),
    position: integer("position").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("interview_round_types_workspace_id_id").on(t.workspaceId, t.id),
    unique("interview_round_types_workspace_key").on(t.workspaceId, t.key),
    check("interview_round_types_duration", sql`${t.defaultDurationMin} BETWEEN 10 AND 240`),
    index("interview_round_types_workspace_position_idx").on(t.workspaceId, t.position),
  ],
);

export const interviews = pgTable(
  "interviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    applicationId: uuid("application_id").notNull(),
    /** The rubric version used (D8); locked when the interview is inserted (Req 2.2). */
    rubricVersionId: uuid("rubric_version_id").notNull(),
    roundType: text("round_type").notNull(),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    plannedDurationMin: integer("planned_duration_min").notNull(),
    /** Spec 05 writes `scheduled` and `cancelled` only; spec 06 writes the others. */
    status: interviewStatus("status").notNull().default("scheduled"),
    note: text("note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    unique("interviews_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "interviews_application_fk",
      columns: [t.workspaceId, t.applicationId],
      foreignColumns: [applications.workspaceId, applications.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interviews_rubric_version_fk",
      columns: [t.workspaceId, t.rubricVersionId],
      foreignColumns: [rubricVersions.workspaceId, rubricVersions.id],
    }),
    foreignKey({
      name: "interviews_round_type_fk",
      columns: [t.workspaceId, t.roundType],
      foreignColumns: [interviewRoundTypes.workspaceId, interviewRoundTypes.key],
    }),
    check("interviews_planned_duration", sql`${t.plannedDurationMin} BETWEEN 10 AND 240`),
    check("interviews_note_length", sql`${t.note} IS NULL OR char_length(${t.note}) <= 1000`),
    index("interviews_workspace_scheduled_idx").on(t.workspaceId, t.scheduledAt),
    index("interviews_workspace_application_idx").on(t.workspaceId, t.applicationId),
  ],
);

/** Assigned interviewers (Req 2.6). Removing the member removes their rows (Req 2.9). */
export const interviewParticipants = pgTable(
  "interview_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    interviewId: uuid("interview_id").notNull(),
    userId: uuid("user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("interview_participants_interview_user").on(t.interviewId, t.userId),
    foreignKey({
      name: "interview_participants_interview_fk",
      columns: [t.workspaceId, t.interviewId],
      foreignColumns: [interviews.workspaceId, interviews.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interview_participants_member_fk",
      columns: [t.workspaceId, t.userId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.userId],
    }).onDelete("cascade"),
    index("interview_participants_user_idx").on(t.workspaceId, t.userId),
  ],
);

/**
 * One current plan per interview (D7), or one coverage-only analysis per application
 * (`interview_id` null, Req 11.2). Coverage, claims, gaps and carry-over are replaced as a whole
 * by each generation and validated with Zod before every write; people edit plan items only.
 */
export const interviewPlans = pgTable(
  "interview_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    interviewId: uuid("interview_id"),
    applicationId: uuid("application_id").notNull(),
    /** +1 on every write; the 409 check for concurrent edits (Req 7.5). */
    revision: integer("revision").notNull().default(1),
    questionCount: integer("question_count").notNull().default(PLAN_QUESTION_COUNT_DEFAULT),
    mixTechnicalPct: integer("mix_technical_pct").notNull().default(PLAN_MIX_TECHNICAL_DEFAULT),
    /** FK `on delete set null (profile_id)` in migration 0012 (Drizzle can't express it). */
    profileId: uuid("profile_id"),
    coverage: jsonb("coverage").$type<CoverageEntry[]>().notNull().default([]),
    claims: jsonb("claims").$type<PlanClaim[]>().notNull().default([]),
    gaps: jsonb("gaps").$type<PlanGap[]>().notNull().default([]),
    carryOver: jsonb("carry_over").$type<CarryOverItem[]>().notNull().default([]),
    generation: jsonb("generation").$type<PlanGeneration>(),
    /** Safe code when the `interview.prep.start` job couldn't start a run. */
    startErrorCode: text("start_error_code"),
    startErrorAt: timestamp("start_error_at", { withTimezone: true }),
    generatedAt: timestamp("generated_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("interview_plans_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "interview_plans_interview_fk",
      columns: [t.workspaceId, t.interviewId],
      foreignColumns: [interviews.workspaceId, interviews.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interview_plans_application_fk",
      columns: [t.workspaceId, t.applicationId],
      foreignColumns: [applications.workspaceId, applications.id],
    }).onDelete("cascade"),
    uniqueIndex("interview_plans_interview_unique")
      .on(t.interviewId)
      .where(sql`${t.interviewId} IS NOT NULL`),
    uniqueIndex("interview_plans_analysis_unique")
      .on(t.applicationId)
      .where(sql`${t.interviewId} IS NULL`),
    check("interview_plans_revision", sql`${t.revision} >= 1`),
    check("interview_plans_question_count", sql`${t.questionCount} BETWEEN 3 AND 20`),
    check(
      "interview_plans_mix",
      sql`${t.mixTechnicalPct} BETWEEN 0 AND 100 AND ${t.mixTechnicalPct} % 10 = 0`,
    ),
    index("interview_plans_application_idx").on(t.workspaceId, t.applicationId),
  ],
);

/** One row per question with its key points. AI and human values are stored apart (Req 7.2). */
export const interviewPlanItems = pgTable(
  "interview_plan_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    planId: uuid("plan_id").notNull(),
    position: integer("position").notNull(),
    origin: planItemOrigin("origin").notNull(),
    kind: planQuestionKind("kind").notNull(),
    /** What the model wrote; never overwritten by a person. */
    aiQuestion: text("ai_question"),
    aiWhy: text("ai_why"),
    aiKeyPoints: jsonb("ai_key_points").$type<KeyPoint[]>(),
    /** The values shown: equal to the AI values until a person edits them. */
    question: text("question").notNull(),
    why: text("why").notNull().default(""),
    keyPoints: jsonb("key_points").$type<KeyPoint[]>().notNull().default([]),
    targetType: planTargetType("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    sources: jsonb("sources").$type<SourceRef[]>().notNull(),
    priority: smallint("priority").notNull().default(2),
    /** Set only by a person (Req 7.7). */
    pinned: boolean("pinned").notNull().default(false),
    editedBy: uuid("edited_by").references(() => users.id),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    /** Soft delete (Req 7.6), so "Generate more" doesn't bring a question back. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** `normalise(question)` from `@ii/ai/safety`, computed where items are written. */
    normalisedText: text("normalised_text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("interview_plan_items_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "interview_plan_items_plan_fk",
      columns: [t.workspaceId, t.planId],
      foreignColumns: [interviewPlans.workspaceId, interviewPlans.id],
    }).onDelete("cascade"),
    check("interview_plan_items_sources", sql`jsonb_array_length(${t.sources}) >= 1`),
    check("interview_plan_items_priority", sql`${t.priority} BETWEEN 1 AND 3`),
    index("interview_plan_items_plan_idx").on(t.workspaceId, t.planId, t.position),
  ],
);

export type InterviewRoundType = typeof interviewRoundTypes.$inferSelect;
export type Interview = typeof interviews.$inferSelect;
export type InterviewParticipant = typeof interviewParticipants.$inferSelect;
export type InterviewPlan = typeof interviewPlans.$inferSelect;
export type InterviewPlanItem = typeof interviewPlanItems.$inferSelect;

export type WorkflowRun = typeof workflowRuns.$inferSelect;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];
export type LlmUsageRow = typeof llmUsage.$inferSelect;
export type WorkspaceAiLimits = typeof workspaceAiLimits.$inferSelect;
export type KbDocument = typeof kbDocuments.$inferSelect;
export type KbChunk = typeof kbChunks.$inferSelect;

/* =============================================================================================
 * Phase 3: desktop app, live copilot and practice interviews (spec 06, design.md "Data model").
 * Tenant tables use composite foreign keys on the workspace. RLS, grants, the triggers (status
 * moves, consent binding, suggestion moves, segment references), the `on delete set null (col)`
 * FKs and the backfill are in the custom part of migration 0013.
 * ===========================================================================================*/

export const consentMode = pgEnum("consent_mode", ["notice_only", "explicit_agreement"]);
export const consentOutcome = pgEnum("consent_outcome", ["confirmed", "declined"]);
export const candidateAgreement = pgEnum("candidate_agreement", [
  "agreed",
  "declined",
  "not_asked",
]);
export const sessionKind = pgEnum("session_kind", SESSION_KINDS);
export const captureMode = pgEnum("capture_mode", CAPTURE_MODES);
export const sessionStatus = pgEnum("session_status", SESSION_STATUSES);
export const sessionEndedReason = pgEnum("session_ended_reason", [
  "ended",
  "abandoned",
  "time_limit",
  "max_duration",
  "access_lost",
]);
export const sessionEventType = pgEnum("session_event_type", SESSION_EVENT_TYPES);
export const speakerRole = pgEnum("speaker_role", SPEAKER_ROLES);
export const transcriptChannel = pgEnum("transcript_channel", CHANNELS);
export const coverageTargetType = pgEnum("coverage_target_type", COVERAGE_TARGET_TYPES);
export const coverageEventLevel = pgEnum("coverage_event_level", ["touched", "covered"]);
export const coverageOverrideState = pgEnum("coverage_override_state", ["covered", "not_covered"]);
export const suggestionType = pgEnum("suggestion_type", SUGGESTION_TYPES);
export const suggestionOrigin = pgEnum("suggestion_origin", SUGGESTION_ORIGINS);
export const suggestionStatus = pgEnum("suggestion_status", SUGGESTION_STATUSES);
export const claimKind = pgEnum("claim_kind", CLAIM_KINDS);
export const noteKind = pgEnum("note_kind", ["note", "flag"]);
export const mediaChannel = pgEnum("media_channel", ["mic", "system"]);
export const uploadStatus = pgEnum("upload_status", ["uploading", "complete", "failed"]);
export const personaOrigin = pgEnum("persona_origin", ["seed", "generated"]);

/** One-time desktop sign-in codes (D1). Not tenant-owned, like the Better Auth tables. */
export const desktopAuthCodes = pgTable("desktop_auth_codes", {
  codeHash: text("code_hash").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Immutable notice versions (Req 4): a change creates version N+1. */
export const noticeVersions = pgTable(
  "notice_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    version: integer("version").notNull(),
    invitationLine: text("invitation_line").notNull(),
    noticeText: text("notice_text").notNull(),
    readAloudScript: text("read_aloud_script").notNull(),
    consentMode: consentMode("consent_mode").notNull(),
    recordingEnabled: boolean("recording_enabled").notNull(),
    /** Null only for the version 1 rows the migration backfilled. */
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("notice_versions_workspace_id_id").on(t.workspaceId, t.id),
    unique("notice_versions_workspace_version").on(t.workspaceId, t.version),
    check("notice_versions_version", sql`${t.version} >= 1`),
  ],
);

export const workspaceCaptureSettings = pgTable(
  "workspace_capture_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    currentNoticeVersionId: uuid("current_notice_version_id").notNull(),
    recordingRetentionDays: integer("recording_retention_days").notNull().default(90),
    transcriptRetentionDays: integer("transcript_retention_days").notNull().default(365),
    practiceRetentionDays: integer("practice_retention_days").notNull().default(7),
    practiceSessionCapUsd: usd("practice_session_cap_usd").notNull().default(0.5),
    practiceDailyCapUsd: usd("practice_daily_cap_usd").notNull().default(3),
    liveMinutesQuotaMonth: integer("live_minutes_quota_month"),
    sessionMaxMinutes: integer("session_max_minutes").notNull().default(120),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "workspace_capture_settings_notice_fk",
      columns: [t.workspaceId, t.currentNoticeVersionId],
      foreignColumns: [noticeVersions.workspaceId, noticeVersions.id],
    }),
    check(
      "workspace_capture_settings_valid",
      sql`${t.recordingRetentionDays} >= 1 AND ${t.transcriptRetentionDays} >= 1
          AND ${t.practiceRetentionDays} BETWEEN 1 AND 90 AND ${t.practiceSessionCapUsd} >= 0
          AND ${t.practiceDailyCapUsd} >= 0 AND ${t.sessionMaxMinutes} BETWEEN 10 AND 600
          AND (${t.liveMinutesQuotaMonth} IS NULL OR ${t.liveMinutesQuotaMonth} >= 0)`,
    ),
  ],
);

/** Consent before capture (Req 5). Server time; bound to one session, once (trigger). */
export const interviewConsents = pgTable(
  "interview_consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    interviewId: uuid("interview_id").notNull(),
    noticeVersionId: uuid("notice_version_id").notNull(),
    consentMode: consentMode("consent_mode").notNull(),
    outcome: consentOutcome("outcome").notNull(),
    candidateAgreement: candidateAgreement("candidate_agreement").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    sessionId: uuid("session_id").unique("interview_consents_session_unique"),
  },
  (t) => [
    unique("interview_consents_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "interview_consents_interview_fk",
      columns: [t.workspaceId, t.interviewId],
      foreignColumns: [interviews.workspaceId, interviews.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interview_consents_notice_fk",
      columns: [t.workspaceId, t.noticeVersionId],
      foreignColumns: [noticeVersions.workspaceId, noticeVersions.id],
    }),
    check(
      "interview_consents_agreement",
      sql`(${t.consentMode} = 'notice_only' AND ${t.candidateAgreement} = 'not_asked')
          OR (${t.consentMode} = 'explicit_agreement' AND ${t.outcome} = 'confirmed'
              AND ${t.candidateAgreement} = 'agreed')
          OR (${t.consentMode} = 'explicit_agreement' AND ${t.outcome} = 'declined')`,
    ),
    index("interview_consents_interview_idx").on(t.workspaceId, t.interviewId),
  ],
);

/** Fictional practice personas (D17). Never derived from a real candidate. */
export const practicePersonas = pgTable(
  "practice_personas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    roleId: uuid("role_id").notNull(),
    name: text("name").notNull(),
    seniority: text("seniority").notNull(),
    background: text("background").notNull(),
    strengths: text("strengths")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    gaps: text("gaps")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** A synthetic `CandidateProfileData` with ProfileFact IDs. */
    profile: jsonb("profile").$type<Record<string, unknown>>().notNull(),
    /** Answers used when the model is down or the budget is spent ("Scripted"). */
    scriptedAnswers: jsonb("scripted_answers").$type<string[]>().notNull().default([]),
    origin: personaOrigin("origin").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("practice_personas_workspace_id_id").on(t.workspaceId, t.id),
    unique("practice_personas_role_name").on(t.workspaceId, t.roleId, t.name),
    foreignKey({
      name: "practice_personas_role_fk",
      columns: [t.workspaceId, t.roleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
  ],
);

/** Live and practice sessions (design.md "Status machine"). */
export const interviewSessions = pgTable(
  "interview_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    kind: sessionKind("kind").notNull(),
    interviewId: uuid("interview_id"),
    consentId: uuid("consent_id").unique("interview_sessions_consent_unique"),
    noticeVersionId: uuid("notice_version_id"),
    recordingEnabled: boolean("recording_enabled").notNull(),
    practiceRoleId: uuid("practice_role_id"),
    practiceRubricVersionId: uuid("practice_rubric_version_id"),
    practicePersonaId: uuid("practice_persona_id"),
    practiceWeakSpots: jsonb("practice_weak_spots").$type<WeakSpot[]>(),
    startedBy: uuid("started_by")
      .notNull()
      .references(() => users.id),
    captureMode: captureMode("capture_mode").notNull(),
    status: sessionStatus("status").notNull().default("in_progress"),
    failureCode: text("failure_code"),
    endedReason: sessionEndedReason("ended_reason"),
    scheduledStart: timestamp("scheduled_start", { withTimezone: true }),
    actualStartedAt: timestamp("actual_started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    lastClientAt: timestamp("last_client_at", { withTimezone: true }).notNull().defaultNow(),
    /** FK `on delete set null (copilot_run_id)` in migration 0013. */
    copilotRunId: uuid("copilot_run_id"),
    aiCostUsd: usd("ai_cost_usd").notNull().default(0),
    rollingSummary: text("rolling_summary"),
    summaryThroughSeq: integer("summary_through_seq"),
    appVersion: text("app_version"),
    deviceInfo: jsonb("device_info").$type<{ os: string; arch: string }>(),
    audioQuality: jsonb("audio_quality").$type<{ warnings: number; codes: string[] }>(),
    screenShareWarningAcknowledged: boolean("screen_share_warning_acknowledged"),
    questionsAsked: integer("questions_asked"),
    finalCoverage: jsonb("final_coverage").$type<unknown[]>(),
    /** Pauses and reconnects from the session record (counts and offsets only). */
    record: jsonb("record").$type<Record<string, unknown>>(),
    recordSyncedAt: timestamp("record_synced_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    textPurgedAt: timestamp("text_purged_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("interview_sessions_workspace_id_id").on(t.workspaceId, t.id),
    foreignKey({
      name: "interview_sessions_interview_fk",
      columns: [t.workspaceId, t.interviewId],
      foreignColumns: [interviews.workspaceId, interviews.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interview_sessions_consent_fk",
      columns: [t.workspaceId, t.consentId],
      foreignColumns: [interviewConsents.workspaceId, interviewConsents.id],
    }),
    foreignKey({
      name: "interview_sessions_notice_fk",
      columns: [t.workspaceId, t.noticeVersionId],
      foreignColumns: [noticeVersions.workspaceId, noticeVersions.id],
    }),
    foreignKey({
      name: "interview_sessions_practice_role_fk",
      columns: [t.workspaceId, t.practiceRoleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "interview_sessions_practice_rubric_fk",
      columns: [t.workspaceId, t.practiceRubricVersionId],
      foreignColumns: [rubricVersions.workspaceId, rubricVersions.id],
    }),
    foreignKey({
      name: "interview_sessions_practice_persona_fk",
      columns: [t.workspaceId, t.practicePersonaId],
      foreignColumns: [practicePersonas.workspaceId, practicePersonas.id],
    }).onDelete("cascade"),
    check(
      "interview_sessions_kind",
      sql`(${t.kind} = 'interview' AND ${t.interviewId} IS NOT NULL AND ${t.consentId} IS NOT NULL
           AND ${t.noticeVersionId} IS NOT NULL AND ${t.practiceRoleId} IS NULL
           AND ${t.practicePersonaId} IS NULL AND ${t.practiceRubricVersionId} IS NULL
           AND ${t.captureMode} <> 'browser')
       OR (${t.kind} = 'practice' AND ${t.interviewId} IS NULL AND ${t.consentId} IS NULL
           AND ${t.noticeVersionId} IS NULL AND ${t.practiceRoleId} IS NOT NULL
           AND ${t.practicePersonaId} IS NOT NULL AND ${t.recordingEnabled} = false
           AND ${t.captureMode} = 'browser')`,
    ),
    check("interview_sessions_cost", sql`${t.aiCostUsd} >= 0`),
    uniqueIndex("interview_sessions_one_active")
      .on(t.workspaceId, t.interviewId)
      .where(sql`${t.status} IN ('in_progress', 'syncing') AND ${t.interviewId} IS NOT NULL`),
    index("interview_sessions_interview_idx").on(t.workspaceId, t.interviewId),
    index("interview_sessions_practice_idx")
      .on(t.workspaceId, t.startedBy, t.actualStartedAt)
      .where(sql`${t.kind} = 'practice'`),
    index("interview_sessions_status_idx").on(t.workspaceId, t.status),
  ],
);

/** A composite FK from a session child to its session, cascading. */
const sessionFk = (name: string, t: { workspaceId: AnyPgColumn; sessionId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.workspaceId, t.sessionId],
    foreignColumns: [interviewSessions.workspaceId, interviewSessions.id],
  }).onDelete("cascade");

export const sessionEvents = pgTable(
  "session_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    seq: integer("seq").notNull(),
    atMs: integer("at_ms").notNull(),
    type: sessionEventType("type").notNull(),
    code: text("code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("session_events_session_seq").on(t.sessionId, t.seq),
    sessionFk("session_events_session_fk", t),
  ],
);

export const sessionSpeakers = pgTable(
  "session_speakers",
  {
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    speaker: text("speaker").notNull(),
    role: speakerRole("role").notNull(),
    setBy: uuid("set_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "session_speakers_pk", columns: [t.sessionId, t.speaker] }),
    sessionFk("session_speakers_session_fk", t),
  ],
);

export const transcriptSegments = pgTable(
  "transcript_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    seq: integer("seq").notNull(),
    channel: transcriptChannel("channel").notNull(),
    startMs: integer("start_ms").notNull(),
    endMs: integer("end_ms").notNull(),
    speaker: text("speaker").notNull(),
    text: text("text"),
    originalText: text("original_text"),
    confidence: real("confidence"),
    /**
     * ADR-032: "live" while the interview runs; "recording" for the final transcript made from
     * the recording afterwards. When a session has recording segments, they are its transcript.
     */
    source: text("source").notNull().default("live"),
    editedBy: uuid("edited_by").references(() => users.id, { onDelete: "set null" }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("transcript_segments_workspace_id_id").on(t.workspaceId, t.id),
    unique("transcript_segments_session_seq").on(t.sessionId, t.seq),
    sessionFk("transcript_segments_session_fk", t),
    check("transcript_segments_times", sql`${t.startMs} >= 0 AND ${t.endMs} >= ${t.startMs}`),
    check("transcript_segments_source", sql`${t.source} IN ('live', 'recording')`),
    index("transcript_segments_session_start_idx").on(t.sessionId, t.startMs),
  ],
);

export const coverageEvents = pgTable(
  "coverage_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    turnSeq: integer("turn_seq").notNull(),
    targetType: coverageTargetType("target_type").notNull(),
    targetId: text("target_id").notNull(),
    level: coverageEventLevel("level").notNull(),
    segmentIds: uuid("segment_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    sessionFk("coverage_events_session_fk", t),
    index("coverage_events_session_idx").on(t.sessionId, t.targetType, t.targetId),
  ],
);

export const coverageOverrides = pgTable(
  "coverage_overrides",
  {
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    targetType: coverageTargetType("target_type").notNull(),
    targetId: text("target_id").notNull(),
    state: coverageOverrideState("state").notNull(),
    setBy: uuid("set_by")
      .notNull()
      .references(() => users.id),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "coverage_overrides_pk",
      columns: [t.sessionId, t.targetType, t.targetId],
    }),
    sessionFk("coverage_overrides_session_fk", t),
  ],
);

export const suggestedQuestions = pgTable(
  "suggested_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    turnSeq: integer("turn_seq").notNull(),
    type: suggestionType("type").notNull(),
    question: text("question").notNull(),
    why: text("why").notNull(),
    keyPoints: jsonb("key_points").$type<LiveKeyPoint[]>().notNull().default([]),
    targets: jsonb("targets").$type<string[]>().notNull().default([]),
    sources: jsonb("sources").$type<LiveSourceRef[]>().notNull(),
    priority: smallint("priority").notNull().default(2),
    origin: suggestionOrigin("origin").notNull(),
    /** FK `on delete set null (plan_item_id)` to interview_plan_items in migration 0013. */
    planItemId: uuid("plan_item_id"),
    status: suggestionStatus("status").notNull().default("shown"),
    shownAt: timestamp("shown_at", { withTimezone: true }).notNull().defaultNow(),
    actedAt: timestamp("acted_at", { withTimezone: true }),
    actedBy: uuid("acted_by").references(() => users.id, { onDelete: "set null" }),
    actionId: uuid("action_id").unique("suggested_questions_action_unique"),
  },
  (t) => [
    unique("suggested_questions_workspace_id_id").on(t.workspaceId, t.id),
    sessionFk("suggested_questions_session_fk", t),
    check("suggested_questions_sources", sql`jsonb_array_length(${t.sources}) >= 1`),
    check("suggested_questions_priority", sql`${t.priority} BETWEEN 1 AND 3`),
    index("suggested_questions_session_idx").on(t.sessionId, t.turnSeq),
  ],
);

export const sessionClaims = pgTable(
  "session_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    turnSeq: integer("turn_seq").notNull(),
    kind: claimKind("kind").notNull(),
    subject: text("subject"),
    value: text("value"),
    quote: text("quote"),
    segmentIds: uuid("segment_ids").array().notNull(),
    atMs: integer("at_ms").notNull(),
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("session_claims_workspace_id_id").on(t.workspaceId, t.id),
    sessionFk("session_claims_session_fk", t),
    check(
      "session_claims_lengths",
      sql`(${t.subject} IS NULL OR char_length(${t.subject}) <= 120)
          AND (${t.value} IS NULL OR char_length(${t.value}) <= 200)
          AND (${t.quote} IS NULL OR char_length(${t.quote}) <= 400)`,
    ),
    index("session_claims_session_idx").on(t.sessionId, t.kind),
  ],
);

export const sessionClashes = pgTable(
  "session_clashes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    claimId: uuid("claim_id").notNull(),
    otherClaimId: uuid("other_claim_id"),
    profileFactId: text("profile_fact_id"),
    suggestionId: uuid("suggestion_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    sessionFk("session_clashes_session_fk", t),
    foreignKey({
      name: "session_clashes_claim_fk",
      columns: [t.workspaceId, t.claimId],
      foreignColumns: [sessionClaims.workspaceId, sessionClaims.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "session_clashes_other_claim_fk",
      columns: [t.workspaceId, t.otherClaimId],
      foreignColumns: [sessionClaims.workspaceId, sessionClaims.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "session_clashes_suggestion_fk",
      columns: [t.workspaceId, t.suggestionId],
      foreignColumns: [suggestedQuestions.workspaceId, suggestedQuestions.id],
    }).onDelete("cascade"),
    check(
      "session_clashes_one_other",
      sql`(${t.otherClaimId} IS NULL) <> (${t.profileFactId} IS NULL)
          AND (${t.profileFactId} IS NULL OR ${t.profileFactId} ~ '^f_[a-z0-9]{8,}$')`,
    ),
  ],
);

export const sessionNotes = pgTable(
  "session_notes",
  {
    /** Client-generated, so a retried `note.add` stores one row. */
    id: uuid("id").primaryKey(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    kind: noteKind("kind").notNull(),
    atMs: integer("at_ms").notNull(),
    text: text("text"),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id),
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    sessionFk("session_notes_session_fk", t),
    check("session_notes_text", sql`${t.text} IS NULL OR char_length(${t.text}) <= 1000`),
    index("session_notes_session_idx").on(t.sessionId, t.atMs),
  ],
);

export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    channel: mediaChannel("channel").notNull(),
    mime: text("mime").notNull().default("audio/webm"),
    /** Never sent to a client; signed URLs only. */
    storageKey: text("storage_key").notNull(),
    chunkCount: integer("chunk_count"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    durationMs: integer("duration_ms"),
    manifestSha256: text("manifest_sha256"),
    uploadStatus: uploadStatus("upload_status").notNull().default("uploading"),
    failureCode: text("failure_code"),
    finalizeAttempts: integer("finalize_attempts").notNull().default(0),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deleteReason: text("delete_reason"),
    ...timestamps,
  },
  (t) => [
    unique("media_assets_workspace_id_id").on(t.workspaceId, t.id),
    unique("media_assets_session_channel").on(t.sessionId, t.channel),
    sessionFk("media_assets_session_fk", t),
  ],
);

export const mediaChunks = pgTable(
  "media_chunks",
  {
    workspaceId: workspaceId(),
    mediaAssetId: uuid("media_asset_id").notNull(),
    idx: integer("idx").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "media_chunks_pk", columns: [t.mediaAssetId, t.idx] }),
    foreignKey({
      name: "media_chunks_asset_fk",
      columns: [t.workspaceId, t.mediaAssetId],
      foreignColumns: [mediaAssets.workspaceId, mediaAssets.id],
    }).onDelete("cascade"),
    check(
      "media_chunks_valid",
      sql`${t.idx} >= 0 AND ${t.sizeBytes} BETWEEN 1 AND 4194304 AND ${t.sha256} ~ '^[a-f0-9]{64}$'`,
    ),
  ],
);

/** Cached term explanations per workspace and role (D22). No session, no candidate. */
export const termExplanations = pgTable(
  "term_explanations",
  {
    workspaceId: workspaceId(),
    roleId: uuid("role_id").notNull(),
    termNorm: text("term_norm").notNull(),
    text: text("text").notNull(),
    agentVersion: integer("agent_version").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "term_explanations_pk", columns: [t.workspaceId, t.roleId, t.termNorm] }),
    foreignKey({
      name: "term_explanations_role_fk",
      columns: [t.workspaceId, t.roleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
    check("term_explanations_text", sql`char_length(${t.text}) BETWEEN 1 AND 160`),
  ],
);

export type NoticeVersion = typeof noticeVersions.$inferSelect;
export type WorkspaceCaptureSettings = typeof workspaceCaptureSettings.$inferSelect;
export type InterviewConsent = typeof interviewConsents.$inferSelect;
export type InterviewSession = typeof interviewSessions.$inferSelect;
export type SessionEvent = typeof sessionEvents.$inferSelect;
export type TranscriptSegment = typeof transcriptSegments.$inferSelect;
export type CoverageEvent = typeof coverageEvents.$inferSelect;
export type CoverageOverride = typeof coverageOverrides.$inferSelect;
export type SuggestedQuestion = typeof suggestedQuestions.$inferSelect;
export type SessionClaim = typeof sessionClaims.$inferSelect;
export type SessionNote = typeof sessionNotes.$inferSelect;
export type MediaAsset = typeof mediaAssets.$inferSelect;
export type MediaChunk = typeof mediaChunks.$inferSelect;
export type PracticePersona = typeof practicePersonas.$inferSelect;
export type TermExplanation = typeof termExplanations.$inferSelect;

/* ================================================================================================
 * Spec 03: hiring policy and the post-interview assessment (design.md "Data model", migration
 * 0015). Every row is a draft or a person's decision about it, stored side by side (FR-1602).
 * ============================================================================================== */

export const assessmentStatus = pgEnum("assessment_status", [
  "needs_review",
  "approved",
  "superseded",
]);
export const answerVerdict = pgEnum("answer_verdict", ANSWER_VERDICTS);
export const cvCheckResult = pgEnum("cv_check_result", CV_CHECK_RESULTS);
export const ratingLevel = pgEnum("rating_level", RATING_LEVELS);
export const policyResult = pgEnum("policy_result", POLICY_RESULTS);
export const reportStatus = pgEnum("report_status", REPORT_STATUSES);

/**
 * One immutable row per saved version (D5). `role_id` NULL is the workspace policy, which holds
 * the threshold and the recruiter switch; role rows hold weights and must-haves.
 */
export const hiringPolicies = pgTable(
  "hiring_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    roleId: uuid("role_id"),
    version: integer("version").notNull(),
    coverageThreshold: numeric("coverage_threshold", { precision: 3, scale: 2, mode: "number" }),
    weights: jsonb("weights").$type<Record<string, number>>().notNull().default({}),
    mustHaves: jsonb("must_haves").$type<string[] | null>(),
    knockOuts: jsonb("knock_outs").$type<PolicyKnockOut[]>().notNull().default([]),
    languages: jsonb("languages").$type<PolicyLanguage[]>().notNull().default([]),
    rules: jsonb("rules").$type<PolicyRule[]>().notNull().default([]),
    recruitersCanEdit: boolean("recruiters_can_edit").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("hiring_policies_workspace_id_id").on(t.workspaceId, t.id),
    unique("hiring_policies_version").on(t.workspaceId, t.roleId, t.version).nullsNotDistinct(),
    foreignKey({
      name: "hiring_policies_role_fk",
      columns: [t.workspaceId, t.roleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
    check("hiring_policies_version_positive", sql`${t.version} >= 1`),
    check(
      "hiring_policies_threshold",
      sql`(${t.roleId} IS NULL) = (${t.coverageThreshold} IS NOT NULL)
        AND (${t.coverageThreshold} IS NULL OR ${t.coverageThreshold} BETWEEN 0.1 AND 1)`,
    ),
  ],
);

/** Expected key points for a question-bank chunk (FR-1503); the latest version is current. */
export const questionBankAnswers = pgTable(
  "question_bank_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    kbDocumentId: uuid("kb_document_id").notNull(),
    chunkRef: text("chunk_ref").notNull(),
    keyPoints: jsonb("key_points").$type<string[]>().notNull(),
    version: integer("version").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("question_bank_answers_workspace_id_id").on(t.workspaceId, t.id),
    unique("question_bank_answers_version").on(
      t.workspaceId,
      t.kbDocumentId,
      t.chunkRef,
      t.version,
    ),
    foreignKey({
      name: "question_bank_answers_document_fk",
      columns: [t.workspaceId, t.kbDocumentId],
      foreignColumns: [kbDocuments.workspaceId, kbDocuments.id],
    }).onDelete("cascade"),
    check("question_bank_answers_points", sql`jsonb_array_length(${t.keyPoints}) BETWEEN 1 AND 6`),
  ],
);

/**
 * One assessment per analysis of a finished session (D1). Written when the run stores its
 * results; `queued`, `running` and `failed` come from the workflow run. A practice assessment has
 * no interview and no application (D13).
 */
export const assessments = pgTable(
  "assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    sessionId: uuid("session_id").notNull(),
    interviewId: uuid("interview_id"),
    applicationId: uuid("application_id"),
    practice: boolean("practice").notNull(),
    rubricVersionId: uuid("rubric_version_id").notNull(),
    /** FKs `on delete set null (…)` in migration 0015. */
    workspacePolicyId: uuid("workspace_policy_id"),
    rolePolicyId: uuid("role_policy_id"),
    policyVersion: text("policy_version").notNull(),
    workflowRunId: uuid("workflow_run_id"),
    status: assessmentStatus("status").notNull().default("needs_review"),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    /** Ratings the reviewer opened (FR-611): "Accept all" needs every one. */
    openedRatingIds: jsonb("opened_rating_ids").$type<string[]>().notNull().default([]),
    /** Dropped and blocked counts by reason (codes and numbers only). */
    counts: jsonb("counts").$type<Record<string, number>>().notNull().default({}),
    /** Transcript limitations shown on the report (pending speakers, reconnects, pauses). */
    limitations: jsonb("limitations").$type<string[]>().notNull().default([]),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    unique("assessments_workspace_id_id").on(t.workspaceId, t.id),
    sessionFk("assessments_session_fk", t),
    foreignKey({
      name: "assessments_interview_fk",
      columns: [t.workspaceId, t.interviewId],
      foreignColumns: [interviews.workspaceId, interviews.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "assessments_application_fk",
      columns: [t.workspaceId, t.applicationId],
      foreignColumns: [applications.workspaceId, applications.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "assessments_rubric_version_fk",
      columns: [t.workspaceId, t.rubricVersionId],
      foreignColumns: [rubricVersions.workspaceId, rubricVersions.id],
    }),
    check(
      "assessments_practice",
      sql`${t.practice} = (${t.interviewId} IS NULL AND ${t.applicationId} IS NULL)
        AND (${t.interviewId} IS NULL) = (${t.applicationId} IS NULL)`,
    ),
    // One current (not superseded) assessment per session.
    uniqueIndex("assessments_current_per_session")
      .on(t.sessionId)
      .where(sql`${t.status} <> 'superseded'`),
    index("assessments_application_idx").on(t.workspaceId, t.applicationId, t.createdAt),
  ],
);

const assessmentFk = (name: string, t: { workspaceId: AnyPgColumn; assessmentId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.workspaceId, t.assessmentId],
    foreignColumns: [assessments.workspaceId, assessments.id],
  }).onDelete("cascade");

const reviewedBy = () => uuid("reviewed_by").references(() => users.id, { onDelete: "set null" });

/** Answer evaluator verdicts (Req 2), one per question–answer pair (D2). */
export const answerEvaluations = pgTable(
  "answer_evaluations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    assessmentId: uuid("assessment_id").notNull(),
    position: smallint("position").notNull(),
    questionText: text("question_text").notNull(),
    questionSegmentIds: uuid("question_segment_ids").array().notNull(),
    answerSegmentIds: uuid("answer_segment_ids").array().notNull(),
    answerQuote: text("answer_quote").notNull().default(""),
    atMs: integer("at_ms").notNull(),
    /** FKs `on delete set null (…)` in migration 0015. */
    planItemId: uuid("plan_item_id"),
    suggestionId: uuid("suggestion_id"),
    keyPointSource: text("key_point_source").notNull(),
    keyPoints: jsonb("key_points").$type<string[]>().notNull().default([]),
    verdict: answerVerdict("verdict").notNull(),
    right: text("right").notNull().default(""),
    missing: text("missing").notNull().default(""),
    confidence: text("confidence").notNull(),
    /** ADR-033: how much the interviewer helped (none, light, substantial); null before v2. */
    guidance: text("guidance"),
    /** ADR-033: what the interviewer supplied (the hint, the concept, the answer). */
    interviewerSupplied: text("interviewer_supplied").notNull().default(""),
    failed: boolean("failed").notNull().default(false),
    humanVerdict: answerVerdict("human_verdict"),
    humanNote: text("human_note"),
    reviewedBy: reviewedBy(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    unique("answer_evaluations_workspace_id_id").on(t.workspaceId, t.id),
    unique("answer_evaluations_position").on(t.assessmentId, t.position),
    check(
      "answer_evaluations_guidance",
      sql`${t.guidance} IS NULL OR ${t.guidance} IN ('none', 'light', 'substantial')`,
    ),
    assessmentFk("answer_evaluations_assessment_fk", t),
    check(
      "answer_evaluations_source",
      sql`${t.keyPointSource} IN ('bank', 'plan', 'suggestion', 'rubric')`,
    ),
    check("answer_evaluations_confidence", sql`${t.confidence} IN ('low', 'medium', 'high')`),
  ],
);

/** CV claims against the transcript (Req 3), neutrally worded. */
export const cvConsistencyChecks = pgTable(
  "cv_consistency_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    assessmentId: uuid("assessment_id").notNull(),
    position: smallint("position").notNull(),
    factId: text("fact_id").notNull(),
    cvQuote: text("cv_quote").notNull(),
    result: cvCheckResult("result").notNull(),
    transcriptQuote: text("transcript_quote"),
    transcriptSegmentIds: uuid("transcript_segment_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    atMs: integer("at_ms"),
    note: text("note").notNull().default(""),
    failed: boolean("failed").notNull().default(false),
  },
  (t) => [
    unique("cv_consistency_checks_workspace_id_id").on(t.workspaceId, t.id),
    assessmentFk("cv_consistency_checks_assessment_fk", t),
    index("cv_consistency_checks_assessment_idx").on(t.assessmentId, t.position),
  ],
);

/** Proposed and confirmed levels (Req 4, FR-604/605), per competency or required language. */
export const competencyRatings = pgTable(
  "competency_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    assessmentId: uuid("assessment_id").notNull(),
    position: smallint("position").notNull(),
    target: text("target").notNull(),
    competencyId: uuid("competency_id"),
    languageId: uuid("language_id"),
    label: text("label").notNull(),
    weight: integer("weight").notNull(),
    proposedLevel: ratingLevel("proposed_level").notNull(),
    anchorLevel: text("anchor_level"),
    rationale: text("rationale").notNull().default(""),
    evidence: jsonb("evidence").$type<RatingEvidence[]>().notNull().default([]),
    limitations: jsonb("limitations").$type<string[]>().notNull().default([]),
    failed: boolean("failed").notNull().default(false),
    confirmedLevel: ratingLevel("confirmed_level"),
    changeReason: text("change_reason"),
    confirmedBy: uuid("confirmed_by").references(() => users.id, { onDelete: "set null" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [
    unique("competency_ratings_workspace_id_id").on(t.workspaceId, t.id),
    unique("competency_ratings_position").on(t.assessmentId, t.position),
    assessmentFk("competency_ratings_assessment_fk", t),
    foreignKey({
      name: "competency_ratings_competency_fk",
      columns: [t.workspaceId, t.competencyId],
      foreignColumns: [rubricCompetencies.workspaceId, rubricCompetencies.id],
    }),
    check(
      "competency_ratings_target",
      sql`(${t.target} = 'competency' AND ${t.competencyId} IS NOT NULL AND ${t.languageId} IS NULL)
        OR (${t.target} = 'language' AND ${t.languageId} IS NOT NULL AND ${t.competencyId} IS NULL)`,
    ),
    check("competency_ratings_weight", sql`${t.weight} BETWEEN 1 AND 10`),
  ],
);

/** Must-haves and knock-outs (Req 5, D11): drafts and a person's confirmation. */
export const policyChecks = pgTable(
  "policy_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    assessmentId: uuid("assessment_id").notNull(),
    position: smallint("position").notNull(),
    criterion: text("criterion").notNull(),
    criterionId: text("criterion_id").notNull(),
    label: text("label").notNull(),
    result: policyResult("result").notNull(),
    evidence: jsonb("evidence").$type<Evidence[]>().notNull().default([]),
    failed: boolean("failed").notNull().default(false),
    humanResult: policyResult("human_result"),
    reviewedBy: reviewedBy(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    unique("policy_checks_workspace_id_id").on(t.workspaceId, t.id),
    unique("policy_checks_position").on(t.assessmentId, t.position),
    assessmentFk("policy_checks_assessment_fk", t),
    check("policy_checks_criterion", sql`${t.criterion} IN ('must_have', 'knock_out')`),
  ],
);

export type ScoreBreakdownLine = ScoreLine & { label: string };

/** Draft (proposed levels, reviewers only) and confirmed (confirmed levels) scores, Req 6. */
export const candidateScores = pgTable(
  "candidate_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    assessmentId: uuid("assessment_id").notNull(),
    applicationId: uuid("application_id"),
    kind: text("kind").notNull(),
    score: smallint("score"),
    coverage: numeric("coverage", { precision: 4, scale: 3, mode: "number" }).notNull(),
    coverageThreshold: numeric("coverage_threshold", {
      precision: 3,
      scale: 2,
      mode: "number",
    }).notNull(),
    breakdown: jsonb("breakdown").$type<ScoreBreakdownLine[]>().notNull(),
    knockOutFlags: jsonb("knock_out_flags").$type<KnockOutFlag[]>().notNull().default([]),
    formulaVersion: text("formula_version").notNull(),
    policyVersion: text("policy_version").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("candidate_scores_workspace_id_id").on(t.workspaceId, t.id),
    unique("candidate_scores_kind").on(t.assessmentId, t.kind),
    assessmentFk("candidate_scores_assessment_fk", t),
    foreignKey({
      name: "candidate_scores_application_fk",
      columns: [t.workspaceId, t.applicationId],
      foreignColumns: [applications.workspaceId, applications.id],
    }).onDelete("cascade"),
    check("candidate_scores_kind_values", sql`${t.kind} IN ('draft', 'confirmed')`),
    check("candidate_scores_range", sql`${t.score} IS NULL OR ${t.score} BETWEEN 0 AND 100`),
    index("candidate_scores_application_idx").on(t.workspaceId, t.applicationId, t.kind),
  ],
);

/** The report (Req 7, D12). Approved versions can't change (KV009); edits start version n+1. */
export const assessmentReports = pgTable(
  "assessment_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    assessmentId: uuid("assessment_id").notNull(),
    version: integer("version").notNull(),
    status: reportStatus("status").notNull(),
    aiSections: jsonb("ai_sections").$type<ReportSections>().notNull(),
    sections: jsonb("sections").$type<ReportSections>().notNull(),
    critic: jsonb("critic").$type<{ pass: boolean; issues: CriticIssue[] }>().notNull(),
    blocked: integer("blocked").notNull().default(0),
    /** Optimistic concurrency for edits and approval. */
    revision: integer("revision").notNull().default(1),
    editedBy: uuid("edited_by").references(() => users.id, { onDelete: "set null" }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("assessment_reports_workspace_id_id").on(t.workspaceId, t.id),
    unique("assessment_reports_version").on(t.assessmentId, t.version),
    assessmentFk("assessment_reports_assessment_fk", t),
    check("assessment_reports_version_positive", sql`${t.version} >= 1`),
    check(
      "assessment_reports_approved",
      sql`(${t.status} = 'approved') = (${t.approvedAt} IS NOT NULL)`,
    ),
  ],
);

/** The comparison agent's summary for a set of candidates (D14), reused while inputs match. */
export const comparisonSummaries = pgTable(
  "comparison_summaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    roleId: uuid("role_id").notNull(),
    applicationIds: uuid("application_ids").array().notNull(),
    inputHash: text("input_hash").notNull(),
    output: jsonb("output").$type<unknown>().notNull(),
    /** FK `on delete set null (workflow_run_id)` in migration 0015. */
    workflowRunId: uuid("workflow_run_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("comparison_summaries_workspace_id_id").on(t.workspaceId, t.id),
    unique("comparison_summaries_hash").on(t.workspaceId, t.inputHash),
    foreignKey({
      name: "comparison_summaries_role_fk",
      columns: [t.workspaceId, t.roleId],
      foreignColumns: [jobRoles.workspaceId, jobRoles.id],
    }).onDelete("cascade"),
  ],
);

export type HiringPolicy = typeof hiringPolicies.$inferSelect;
export type QuestionBankAnswer = typeof questionBankAnswers.$inferSelect;
export type Assessment = typeof assessments.$inferSelect;
export type AnswerEvaluation = typeof answerEvaluations.$inferSelect;
export type CvConsistencyCheck = typeof cvConsistencyChecks.$inferSelect;
export type CompetencyRating = typeof competencyRatings.$inferSelect;
export type PolicyCheck = typeof policyChecks.$inferSelect;
export type CandidateScore = typeof candidateScores.$inferSelect;
export type AssessmentReport = typeof assessmentReports.$inferSelect;
export type ComparisonSummary = typeof comparisonSummaries.$inferSelect;
