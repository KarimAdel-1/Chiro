CREATE TYPE "public"."candidate_agreement" AS ENUM('agreed', 'declined', 'not_asked');--> statement-breakpoint
CREATE TYPE "public"."capture_mode" AS ENUM('video_call', 'in_person', 'browser');--> statement-breakpoint
CREATE TYPE "public"."claim_kind" AS ENUM('employer', 'role_title', 'date', 'duration', 'team_size', 'technology', 'project_scope');--> statement-breakpoint
CREATE TYPE "public"."consent_mode" AS ENUM('notice_only', 'explicit_agreement');--> statement-breakpoint
CREATE TYPE "public"."consent_outcome" AS ENUM('confirmed', 'declined');--> statement-breakpoint
CREATE TYPE "public"."coverage_event_level" AS ENUM('touched', 'covered');--> statement-breakpoint
CREATE TYPE "public"."coverage_override_state" AS ENUM('covered', 'not_covered');--> statement-breakpoint
CREATE TYPE "public"."coverage_target_type" AS ENUM('competency', 'requirement', 'claim');--> statement-breakpoint
CREATE TYPE "public"."media_channel" AS ENUM('mic', 'system');--> statement-breakpoint
CREATE TYPE "public"."note_kind" AS ENUM('note', 'flag');--> statement-breakpoint
CREATE TYPE "public"."persona_origin" AS ENUM('seed', 'generated');--> statement-breakpoint
CREATE TYPE "public"."session_ended_reason" AS ENUM('ended', 'abandoned', 'time_limit', 'max_duration', 'access_lost');--> statement-breakpoint
CREATE TYPE "public"."session_event_type" AS ENUM('started', 'paused', 'resumed', 'disconnected', 'reconnected', 'quality_warning', 'capture_stopped', 'capture_restarted', 'ended');--> statement-breakpoint
CREATE TYPE "public"."session_kind" AS ENUM('interview', 'practice');--> statement-breakpoint
CREATE TYPE "public"."session_status" AS ENUM('in_progress', 'syncing', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."speaker_role" AS ENUM('interviewer', 'candidate', 'other');--> statement-breakpoint
CREATE TYPE "public"."suggestion_origin" AS ENUM('model', 'repair', 'claims', 'fallback_plan', 'fallback_requirement');--> statement-breakpoint
CREATE TYPE "public"."suggestion_status" AS ENUM('shown', 'asked', 'dismissed', 'pinned');--> statement-breakpoint
CREATE TYPE "public"."suggestion_type" AS ENUM('follow_up', 'verify_claim', 'cover_gap', 'consistency', 'planned');--> statement-breakpoint
CREATE TYPE "public"."transcript_channel" AS ENUM('mic', 'system', 'synthetic');--> statement-breakpoint
CREATE TYPE "public"."upload_status" AS ENUM('uploading', 'complete', 'failed');--> statement-breakpoint
CREATE TABLE "coverage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"turn_seq" integer NOT NULL,
	"target_type" "coverage_target_type" NOT NULL,
	"target_id" text NOT NULL,
	"level" "coverage_event_level" NOT NULL,
	"segment_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coverage_overrides" (
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"target_type" "coverage_target_type" NOT NULL,
	"target_id" text NOT NULL,
	"state" "coverage_override_state" NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coverage_overrides_pk" PRIMARY KEY("session_id","target_type","target_id")
);
--> statement-breakpoint
CREATE TABLE "desktop_auth_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"code_challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "interview_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"interview_id" uuid NOT NULL,
	"notice_version_id" uuid NOT NULL,
	"consent_mode" "consent_mode" NOT NULL,
	"outcome" "consent_outcome" NOT NULL,
	"candidate_agreement" "candidate_agreement" NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"session_id" uuid,
	CONSTRAINT "interview_consents_session_unique" UNIQUE("session_id"),
	CONSTRAINT "interview_consents_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "interview_consents_agreement" CHECK (("interview_consents"."consent_mode" = 'notice_only' AND "interview_consents"."candidate_agreement" = 'not_asked')
          OR ("interview_consents"."consent_mode" = 'explicit_agreement' AND "interview_consents"."outcome" = 'confirmed'
              AND "interview_consents"."candidate_agreement" = 'agreed')
          OR ("interview_consents"."consent_mode" = 'explicit_agreement' AND "interview_consents"."outcome" = 'declined'))
);
--> statement-breakpoint
CREATE TABLE "interview_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "session_kind" NOT NULL,
	"interview_id" uuid,
	"consent_id" uuid,
	"notice_version_id" uuid,
	"recording_enabled" boolean NOT NULL,
	"practice_role_id" uuid,
	"practice_rubric_version_id" uuid,
	"practice_persona_id" uuid,
	"practice_weak_spots" jsonb,
	"started_by" uuid NOT NULL,
	"capture_mode" "capture_mode" NOT NULL,
	"status" "session_status" DEFAULT 'in_progress' NOT NULL,
	"failure_code" text,
	"ended_reason" "session_ended_reason",
	"scheduled_start" timestamp with time zone,
	"actual_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"duration_ms" integer,
	"last_client_at" timestamp with time zone DEFAULT now() NOT NULL,
	"copilot_run_id" uuid,
	"ai_cost_usd" numeric(12, 6) DEFAULT 0 NOT NULL,
	"rolling_summary" text,
	"summary_through_seq" integer,
	"app_version" text,
	"device_info" jsonb,
	"audio_quality" jsonb,
	"screen_share_warning_acknowledged" boolean,
	"questions_asked" integer,
	"final_coverage" jsonb,
	"record" jsonb,
	"record_synced_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"text_purged_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interview_sessions_consent_unique" UNIQUE("consent_id"),
	CONSTRAINT "interview_sessions_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "interview_sessions_kind" CHECK (("interview_sessions"."kind" = 'interview' AND "interview_sessions"."interview_id" IS NOT NULL AND "interview_sessions"."consent_id" IS NOT NULL
           AND "interview_sessions"."notice_version_id" IS NOT NULL AND "interview_sessions"."practice_role_id" IS NULL
           AND "interview_sessions"."practice_persona_id" IS NULL AND "interview_sessions"."practice_rubric_version_id" IS NULL
           AND "interview_sessions"."capture_mode" <> 'browser')
       OR ("interview_sessions"."kind" = 'practice' AND "interview_sessions"."interview_id" IS NULL AND "interview_sessions"."consent_id" IS NULL
           AND "interview_sessions"."notice_version_id" IS NULL AND "interview_sessions"."practice_role_id" IS NOT NULL
           AND "interview_sessions"."practice_persona_id" IS NOT NULL AND "interview_sessions"."recording_enabled" = false
           AND "interview_sessions"."capture_mode" = 'browser')),
	CONSTRAINT "interview_sessions_cost" CHECK ("interview_sessions"."ai_cost_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"channel" "media_channel" NOT NULL,
	"mime" text DEFAULT 'audio/webm' NOT NULL,
	"storage_key" text NOT NULL,
	"chunk_count" integer,
	"size_bytes" bigint,
	"duration_ms" integer,
	"manifest_sha256" text,
	"upload_status" "upload_status" DEFAULT 'uploading' NOT NULL,
	"failure_code" text,
	"finalize_attempts" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"delete_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_assets_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "media_assets_session_channel" UNIQUE("session_id","channel")
);
--> statement-breakpoint
CREATE TABLE "media_chunks" (
	"workspace_id" uuid NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_chunks_pk" PRIMARY KEY("media_asset_id","idx"),
	CONSTRAINT "media_chunks_valid" CHECK ("media_chunks"."idx" >= 0 AND "media_chunks"."size_bytes" BETWEEN 1 AND 4194304 AND "media_chunks"."sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "notice_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"invitation_line" text NOT NULL,
	"notice_text" text NOT NULL,
	"read_aloud_script" text NOT NULL,
	"consent_mode" "consent_mode" NOT NULL,
	"recording_enabled" boolean NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_versions_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "notice_versions_workspace_version" UNIQUE("workspace_id","version"),
	CONSTRAINT "notice_versions_version" CHECK ("notice_versions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "practice_personas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"name" text NOT NULL,
	"seniority" text NOT NULL,
	"background" text NOT NULL,
	"strengths" text[] DEFAULT '{}'::text[] NOT NULL,
	"gaps" text[] DEFAULT '{}'::text[] NOT NULL,
	"profile" jsonb NOT NULL,
	"scripted_answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"origin" "persona_origin" NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_personas_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "practice_personas_role_name" UNIQUE("workspace_id","role_id","name")
);
--> statement-breakpoint
CREATE TABLE "session_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"turn_seq" integer NOT NULL,
	"kind" "claim_kind" NOT NULL,
	"subject" text,
	"value" text,
	"quote" text,
	"segment_ids" uuid[] NOT NULL,
	"at_ms" integer NOT NULL,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_claims_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "session_claims_lengths" CHECK (("session_claims"."subject" IS NULL OR char_length("session_claims"."subject") <= 120)
          AND ("session_claims"."value" IS NULL OR char_length("session_claims"."value") <= 200)
          AND ("session_claims"."quote" IS NULL OR char_length("session_claims"."quote") <= 400))
);
--> statement-breakpoint
CREATE TABLE "session_clashes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"other_claim_id" uuid,
	"profile_fact_id" text,
	"suggestion_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_clashes_one_other" CHECK (("session_clashes"."other_claim_id" IS NULL) <> ("session_clashes"."profile_fact_id" IS NULL)
          AND ("session_clashes"."profile_fact_id" IS NULL OR "session_clashes"."profile_fact_id" ~ '^f_[a-z0-9]{8,}$'))
);
--> statement-breakpoint
CREATE TABLE "session_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"at_ms" integer NOT NULL,
	"type" "session_event_type" NOT NULL,
	"code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_events_session_seq" UNIQUE("session_id","seq")
);
--> statement-breakpoint
CREATE TABLE "session_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"kind" "note_kind" NOT NULL,
	"at_ms" integer NOT NULL,
	"text" text,
	"author_id" uuid NOT NULL,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_notes_text" CHECK ("session_notes"."text" IS NULL OR char_length("session_notes"."text") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "session_speakers" (
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"speaker" text NOT NULL,
	"role" "speaker_role" NOT NULL,
	"set_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_speakers_pk" PRIMARY KEY("session_id","speaker")
);
--> statement-breakpoint
CREATE TABLE "suggested_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"turn_seq" integer NOT NULL,
	"type" "suggestion_type" NOT NULL,
	"question" text NOT NULL,
	"why" text NOT NULL,
	"key_points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources" jsonb NOT NULL,
	"priority" smallint DEFAULT 2 NOT NULL,
	"origin" "suggestion_origin" NOT NULL,
	"plan_item_id" uuid,
	"status" "suggestion_status" DEFAULT 'shown' NOT NULL,
	"shown_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acted_at" timestamp with time zone,
	"acted_by" uuid,
	"action_id" uuid,
	CONSTRAINT "suggested_questions_action_unique" UNIQUE("action_id"),
	CONSTRAINT "suggested_questions_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "suggested_questions_sources" CHECK (jsonb_array_length("suggested_questions"."sources") >= 1),
	CONSTRAINT "suggested_questions_priority" CHECK ("suggested_questions"."priority" BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE "term_explanations" (
	"workspace_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"term_norm" text NOT NULL,
	"text" text NOT NULL,
	"agent_version" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "term_explanations_pk" PRIMARY KEY("workspace_id","role_id","term_norm"),
	CONSTRAINT "term_explanations_text" CHECK (char_length("term_explanations"."text") BETWEEN 1 AND 160)
);
--> statement-breakpoint
CREATE TABLE "transcript_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"channel" "transcript_channel" NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"speaker" text NOT NULL,
	"text" text,
	"original_text" text,
	"confidence" real,
	"edited_by" uuid,
	"edited_at" timestamp with time zone,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transcript_segments_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "transcript_segments_session_seq" UNIQUE("session_id","seq"),
	CONSTRAINT "transcript_segments_times" CHECK ("transcript_segments"."start_ms" >= 0 AND "transcript_segments"."end_ms" >= "transcript_segments"."start_ms")
);
--> statement-breakpoint
CREATE TABLE "workspace_capture_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"current_notice_version_id" uuid NOT NULL,
	"recording_retention_days" integer DEFAULT 90 NOT NULL,
	"transcript_retention_days" integer DEFAULT 365 NOT NULL,
	"practice_retention_days" integer DEFAULT 7 NOT NULL,
	"practice_session_cap_usd" numeric(12, 6) DEFAULT 0.5 NOT NULL,
	"practice_daily_cap_usd" numeric(12, 6) DEFAULT 3 NOT NULL,
	"live_minutes_quota_month" integer,
	"session_max_minutes" integer DEFAULT 120 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_capture_settings_valid" CHECK ("workspace_capture_settings"."recording_retention_days" >= 1 AND "workspace_capture_settings"."transcript_retention_days" >= 1
          AND "workspace_capture_settings"."practice_retention_days" BETWEEN 1 AND 90 AND "workspace_capture_settings"."practice_session_cap_usd" >= 0
          AND "workspace_capture_settings"."practice_daily_cap_usd" >= 0 AND "workspace_capture_settings"."session_max_minutes" BETWEEN 10 AND 600
          AND ("workspace_capture_settings"."live_minutes_quota_month" IS NULL OR "workspace_capture_settings"."live_minutes_quota_month" >= 0))
);
--> statement-breakpoint
ALTER TABLE "coverage_events" ADD CONSTRAINT "coverage_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverage_events" ADD CONSTRAINT "coverage_events_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverage_overrides" ADD CONSTRAINT "coverage_overrides_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverage_overrides" ADD CONSTRAINT "coverage_overrides_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverage_overrides" ADD CONSTRAINT "coverage_overrides_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "desktop_auth_codes" ADD CONSTRAINT "desktop_auth_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_consents" ADD CONSTRAINT "interview_consents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_consents" ADD CONSTRAINT "interview_consents_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_consents" ADD CONSTRAINT "interview_consents_interview_fk" FOREIGN KEY ("workspace_id","interview_id") REFERENCES "public"."interviews"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_consents" ADD CONSTRAINT "interview_consents_notice_fk" FOREIGN KEY ("workspace_id","notice_version_id") REFERENCES "public"."notice_versions"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_interview_fk" FOREIGN KEY ("workspace_id","interview_id") REFERENCES "public"."interviews"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_consent_fk" FOREIGN KEY ("workspace_id","consent_id") REFERENCES "public"."interview_consents"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_notice_fk" FOREIGN KEY ("workspace_id","notice_version_id") REFERENCES "public"."notice_versions"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_practice_role_fk" FOREIGN KEY ("workspace_id","practice_role_id") REFERENCES "public"."job_roles"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_practice_rubric_fk" FOREIGN KEY ("workspace_id","practice_rubric_version_id") REFERENCES "public"."rubric_versions"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_practice_persona_fk" FOREIGN KEY ("workspace_id","practice_persona_id") REFERENCES "public"."practice_personas"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_chunks" ADD CONSTRAINT "media_chunks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_chunks" ADD CONSTRAINT "media_chunks_asset_fk" FOREIGN KEY ("workspace_id","media_asset_id") REFERENCES "public"."media_assets"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_versions" ADD CONSTRAINT "notice_versions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_versions" ADD CONSTRAINT "notice_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_personas" ADD CONSTRAINT "practice_personas_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_personas" ADD CONSTRAINT "practice_personas_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_personas" ADD CONSTRAINT "practice_personas_role_fk" FOREIGN KEY ("workspace_id","role_id") REFERENCES "public"."job_roles"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_claims" ADD CONSTRAINT "session_claims_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_claims" ADD CONSTRAINT "session_claims_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_clashes" ADD CONSTRAINT "session_clashes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_clashes" ADD CONSTRAINT "session_clashes_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_clashes" ADD CONSTRAINT "session_clashes_claim_fk" FOREIGN KEY ("workspace_id","claim_id") REFERENCES "public"."session_claims"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_clashes" ADD CONSTRAINT "session_clashes_other_claim_fk" FOREIGN KEY ("workspace_id","other_claim_id") REFERENCES "public"."session_claims"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_clashes" ADD CONSTRAINT "session_clashes_suggestion_fk" FOREIGN KEY ("workspace_id","suggestion_id") REFERENCES "public"."suggested_questions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_events" ADD CONSTRAINT "session_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_events" ADD CONSTRAINT "session_events_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_notes" ADD CONSTRAINT "session_notes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_notes" ADD CONSTRAINT "session_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_notes" ADD CONSTRAINT "session_notes_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_speakers" ADD CONSTRAINT "session_speakers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_speakers" ADD CONSTRAINT "session_speakers_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_speakers" ADD CONSTRAINT "session_speakers_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggested_questions" ADD CONSTRAINT "suggested_questions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggested_questions" ADD CONSTRAINT "suggested_questions_acted_by_users_id_fk" FOREIGN KEY ("acted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggested_questions" ADD CONSTRAINT "suggested_questions_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_explanations" ADD CONSTRAINT "term_explanations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_explanations" ADD CONSTRAINT "term_explanations_role_fk" FOREIGN KEY ("workspace_id","role_id") REFERENCES "public"."job_roles"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_segments" ADD CONSTRAINT "transcript_segments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_segments" ADD CONSTRAINT "transcript_segments_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_segments" ADD CONSTRAINT "transcript_segments_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_capture_settings" ADD CONSTRAINT "workspace_capture_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_capture_settings" ADD CONSTRAINT "workspace_capture_settings_notice_fk" FOREIGN KEY ("workspace_id","current_notice_version_id") REFERENCES "public"."notice_versions"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coverage_events_session_idx" ON "coverage_events" USING btree ("session_id","target_type","target_id");--> statement-breakpoint
CREATE INDEX "interview_consents_interview_idx" ON "interview_consents" USING btree ("workspace_id","interview_id");--> statement-breakpoint
CREATE UNIQUE INDEX "interview_sessions_one_active" ON "interview_sessions" USING btree ("workspace_id","interview_id") WHERE "interview_sessions"."status" IN ('in_progress', 'syncing') AND "interview_sessions"."interview_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "interview_sessions_interview_idx" ON "interview_sessions" USING btree ("workspace_id","interview_id");--> statement-breakpoint
CREATE INDEX "interview_sessions_practice_idx" ON "interview_sessions" USING btree ("workspace_id","started_by","actual_started_at") WHERE "interview_sessions"."kind" = 'practice';--> statement-breakpoint
CREATE INDEX "interview_sessions_status_idx" ON "interview_sessions" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "session_claims_session_idx" ON "session_claims" USING btree ("session_id","kind");--> statement-breakpoint
CREATE INDEX "session_notes_session_idx" ON "session_notes" USING btree ("session_id","at_ms");--> statement-breakpoint
CREATE INDEX "suggested_questions_session_idx" ON "suggested_questions" USING btree ("session_id","turn_seq");--> statement-breakpoint
CREATE INDEX "transcript_segments_session_start_idx" ON "transcript_segments" USING btree ("session_id","start_ms");--> statement-breakpoint
-- =============================================================================================
-- Spec 06 (desktop app, live copilot, practice), hand-written part: the two FKs Drizzle can't
-- express, minimal grants, row-level security, the triggers (status moves, consent binding,
-- suggestion moves, segment references) and the backfill of capture settings and notice v1.
-- Same pattern as 0006/0009/0012: app_user owns no tables, so every policy applies to it.
-- =============================================================================================

-- A session keeps its live run only while the run exists: finishing the run deletes it (D13) and
-- clears just this column, not the workspace. Same for a suggestion's plan item (spec 05).
ALTER TABLE public.interview_sessions
  ADD CONSTRAINT interview_sessions_copilot_run_fk FOREIGN KEY (workspace_id, copilot_run_id)
  REFERENCES public.workflow_runs (workspace_id, id) ON DELETE SET NULL (copilot_run_id);--> statement-breakpoint
ALTER TABLE public.suggested_questions
  ADD CONSTRAINT suggested_questions_plan_item_fk FOREIGN KEY (workspace_id, plan_item_id)
  REFERENCES public.interview_plan_items (workspace_id, id) ON DELETE SET NULL (plan_item_id);--> statement-breakpoint
CREATE INDEX desktop_auth_codes_created_idx ON public.desktop_auth_codes (created_at);--> statement-breakpoint

-- Grants: the minimum each table needs. Consents, events, coverage events and clashes are
-- append-only; text columns are updated only for edits and retention.
GRANT SELECT, INSERT, UPDATE (used_at), DELETE ON public.desktop_auth_codes TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.notice_versions TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.workspace_capture_settings TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (session_id) ON public.interview_consents TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.interview_sessions TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.session_events TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (role, set_by, updated_at) ON public.session_speakers TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (text, original_text, speaker, edited_by, edited_at, purged_at)
  ON public.transcript_segments TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.coverage_events TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.coverage_overrides TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, acted_at, acted_by, action_id)
  ON public.suggested_questions TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (subject, value, quote, purged_at) ON public.session_claims TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.session_clashes TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (text, purged_at) ON public.session_notes TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.media_assets TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (verified_at) ON public.media_chunks TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.term_explanations TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.practice_personas TO app_user;--> statement-breakpoint

-- Policies: workspace isolation on every tenant table, keyed on the transaction's workspace.
-- Who may read what (assignment, D15, practice ownership) is decided in the services. No FORCE,
-- as in 0006-0012: app_user owns no tables, so the policies always apply to it, and the owner
-- (the migrator) can run the backfill below.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'notice_versions', 'workspace_capture_settings', 'interview_consents', 'practice_personas',
    'interview_sessions', 'session_events', 'session_speakers', 'transcript_segments',
    'coverage_events', 'coverage_overrides', 'suggested_questions', 'session_claims',
    'session_clashes', 'session_notes', 'media_assets', 'media_chunks', 'term_explanations'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I USING (workspace_id = app.current_workspace_id()) '
      'WITH CHECK (workspace_id = app.current_workspace_id())',
      t || '_isolation', t
    );
  END LOOP;
END
$$;--> statement-breakpoint

-- Session status machine (design.md "Status machine"). KV004 (SESSION_STATE_INVALID):
--   a new session that isn't in_progress; in_progress -> syncing for practice, or -> completed for
--   an interview; any move not in the table; a change of kind.
CREATE FUNCTION app.interview_sessions_status_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'in_progress' THEN
      RAISE EXCEPTION 'session_not_in_progress' USING ERRCODE = 'KV004';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'session_kind_fixed' USING ERRCODE = 'KV004';
  END IF;
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF (OLD.status = 'in_progress' AND NEW.status = 'syncing' AND OLD.kind = 'interview')
     OR (OLD.status = 'in_progress' AND NEW.status = 'completed' AND OLD.kind = 'practice')
     OR (OLD.status = 'syncing' AND NEW.status IN ('completed', 'failed'))
     OR (OLD.status = 'failed' AND NEW.status = 'syncing') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'session_move_not_allowed' USING ERRCODE = 'KV004';
END
$$;--> statement-breakpoint
CREATE TRIGGER interview_sessions_status_guard
  BEFORE INSERT OR UPDATE ON public.interview_sessions
  FOR EACH ROW EXECUTE FUNCTION app.interview_sessions_status_guard();--> statement-breakpoint

-- Consent binding (Req 5.7). KV005: the only change is session_id null -> value, once, for a
-- confirmed consent. A declined consent never binds.
CREATE FUNCTION app.interview_consents_bind_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF OLD.session_id IS NOT NULL OR NEW.session_id IS NULL OR OLD.outcome <> 'confirmed'
     OR (NEW.interview_id, NEW.notice_version_id, NEW.consent_mode, NEW.outcome,
         NEW.candidate_agreement, NEW.recorded_by, NEW.recorded_at)
        IS DISTINCT FROM
        (OLD.interview_id, OLD.notice_version_id, OLD.consent_mode, OLD.outcome,
         OLD.candidate_agreement, OLD.recorded_by, OLD.recorded_at) THEN
    RAISE EXCEPTION 'consent_bind_not_allowed' USING ERRCODE = 'KV005';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER interview_consents_bind_guard
  BEFORE UPDATE ON public.interview_consents
  FOR EACH ROW EXECUTE FUNCTION app.interview_consents_bind_guard();--> statement-breakpoint

-- Suggestion moves (Req 23). KV006: shown -> asked | dismissed | pinned; pinned -> asked | dismissed.
CREATE FUNCTION app.suggested_questions_status_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  IF (OLD.status = 'shown' AND NEW.status IN ('asked', 'dismissed', 'pinned'))
     OR (OLD.status = 'pinned' AND NEW.status IN ('asked', 'dismissed')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'suggestion_move_not_allowed' USING ERRCODE = 'KV006';
END
$$;--> statement-breakpoint
CREATE TRIGGER suggested_questions_status_guard
  BEFORE UPDATE ON public.suggested_questions
  FOR EACH ROW EXECUTE FUNCTION app.suggested_questions_status_guard();--> statement-breakpoint

-- Segment references (design.md "Keys, constraints and integrity"). KV007: every entry of
-- segment_ids must be a segment of the same session. Runs with the caller's rights, so RLS
-- applies to the lookup too.
CREATE FUNCTION app.segment_refs_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.segment_ids) AS ref(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.transcript_segments s
      WHERE s.workspace_id = NEW.workspace_id AND s.session_id = NEW.session_id AND s.id = ref.id
    )
  ) THEN
    RAISE EXCEPTION 'segment_reference_invalid' USING ERRCODE = 'KV007';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER coverage_events_segment_refs
  BEFORE INSERT ON public.coverage_events
  FOR EACH ROW EXECUTE FUNCTION app.segment_refs_guard();--> statement-breakpoint
CREATE TRIGGER session_claims_segment_refs
  BEFORE INSERT OR UPDATE OF segment_ids ON public.session_claims
  FOR EACH ROW EXECUTE FUNCTION app.segment_refs_guard();--> statement-breakpoint

-- Backfill (design.md "Migration"): notice version 1 and capture settings for every existing
-- workspace. Must match DEFAULT_NOTICE and DEFAULT_CAPTURE_SETTINGS in
-- packages/shared/src/capture.ts (a test compares them).
INSERT INTO public.notice_versions
  (workspace_id, version, invitation_line, notice_text, read_aloud_script, consent_mode,
   recording_enabled)
SELECT w.id, 1,
  'This interview is recorded and transcribed, with AI assistance for the interviewer. People make all decisions.',
  'This interview is recorded and transcribed. The interviewer uses an AI assistant that suggests questions and takes notes. The assistant doesn''t make decisions: people review everything and make all hiring decisions. Recordings are kept for 90 days and transcripts for one year, then deleted.',
  'Before we start: this interview is recorded and transcribed, and I use an AI assistant that suggests questions. It doesn''t make any decisions; people do. Are you happy to continue?',
  'explicit_agreement', true
FROM public.workspaces w
ON CONFLICT ON CONSTRAINT notice_versions_workspace_version DO NOTHING;--> statement-breakpoint
INSERT INTO public.workspace_capture_settings (workspace_id, current_notice_version_id)
SELECT n.workspace_id, n.id FROM public.notice_versions n WHERE n.version = 1
ON CONFLICT (workspace_id) DO NOTHING;
