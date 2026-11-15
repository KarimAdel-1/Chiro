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
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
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
    status: jobRoleStatus("status").notNull().default("draft"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    unique("job_roles_workspace_id_id").on(t.workspaceId, t.id),
    index("job_roles_workspace_status_idx").on(t.workspaceId, t.status),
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
