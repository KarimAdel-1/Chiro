import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  JOB_ROLE_STATUSES,
  REQUIREMENT_PRIORITIES,
  ROLES,
  STAGE_KINDS,
  type AnchorLevel,
} from "@ii/shared";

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
