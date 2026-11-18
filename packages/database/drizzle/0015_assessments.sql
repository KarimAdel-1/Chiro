CREATE TYPE "public"."answer_verdict" AS ENUM('correct', 'partially_correct', 'incorrect', 'unclear', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."assessment_status" AS ENUM('needs_review', 'approved', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."cv_check_result" AS ENUM('supported', 'contradicted', 'not_discussed');--> statement-breakpoint
CREATE TYPE "public"."policy_result" AS ENUM('met', 'not_met', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."rating_level" AS ENUM('below', 'partially_meets', 'meets', 'exceeds', 'not_assessed');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('draft', 'needs_review', 'approved');--> statement-breakpoint
CREATE TABLE "answer_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"question_text" text NOT NULL,
	"question_segment_ids" uuid[] NOT NULL,
	"answer_segment_ids" uuid[] NOT NULL,
	"answer_quote" text DEFAULT '' NOT NULL,
	"at_ms" integer NOT NULL,
	"plan_item_id" uuid,
	"suggestion_id" uuid,
	"key_point_source" text NOT NULL,
	"key_points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verdict" "answer_verdict" NOT NULL,
	"right" text DEFAULT '' NOT NULL,
	"missing" text DEFAULT '' NOT NULL,
	"confidence" text NOT NULL,
	"failed" boolean DEFAULT false NOT NULL,
	"human_verdict" "answer_verdict",
	"human_note" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "answer_evaluations_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "answer_evaluations_position" UNIQUE("assessment_id","position"),
	CONSTRAINT "answer_evaluations_source" CHECK ("answer_evaluations"."key_point_source" IN ('bank', 'plan', 'suggestion', 'rubric')),
	CONSTRAINT "answer_evaluations_confidence" CHECK ("answer_evaluations"."confidence" IN ('low', 'medium', 'high'))
);
--> statement-breakpoint
CREATE TABLE "assessment_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" "report_status" NOT NULL,
	"ai_sections" jsonb NOT NULL,
	"sections" jsonb NOT NULL,
	"critic" jsonb NOT NULL,
	"blocked" integer DEFAULT 0 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"edited_by" uuid,
	"edited_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_reports_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "assessment_reports_version" UNIQUE("assessment_id","version"),
	CONSTRAINT "assessment_reports_version_positive" CHECK ("assessment_reports"."version" >= 1),
	CONSTRAINT "assessment_reports_approved" CHECK (("assessment_reports"."status" = 'approved') = ("assessment_reports"."approved_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"interview_id" uuid,
	"application_id" uuid,
	"practice" boolean NOT NULL,
	"rubric_version_id" uuid NOT NULL,
	"workspace_policy_id" uuid,
	"role_policy_id" uuid,
	"policy_version" text NOT NULL,
	"workflow_run_id" uuid,
	"status" "assessment_status" DEFAULT 'needs_review' NOT NULL,
	"superseded_at" timestamp with time zone,
	"opened_rating_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"limitations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "assessments_practice" CHECK ("assessments"."practice" = ("assessments"."interview_id" IS NULL AND "assessments"."application_id" IS NULL)
        AND ("assessments"."interview_id" IS NULL) = ("assessments"."application_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "candidate_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"application_id" uuid,
	"kind" text NOT NULL,
	"score" smallint,
	"coverage" numeric(4, 3) NOT NULL,
	"coverage_threshold" numeric(3, 2) NOT NULL,
	"breakdown" jsonb NOT NULL,
	"knock_out_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"formula_version" text NOT NULL,
	"policy_version" text NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_scores_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "candidate_scores_kind" UNIQUE("assessment_id","kind"),
	CONSTRAINT "candidate_scores_kind_values" CHECK ("candidate_scores"."kind" IN ('draft', 'confirmed')),
	CONSTRAINT "candidate_scores_range" CHECK ("candidate_scores"."score" IS NULL OR "candidate_scores"."score" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "comparison_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"application_ids" uuid[] NOT NULL,
	"input_hash" text NOT NULL,
	"output" jsonb NOT NULL,
	"workflow_run_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comparison_summaries_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "comparison_summaries_hash" UNIQUE("workspace_id","input_hash")
);
--> statement-breakpoint
CREATE TABLE "competency_ratings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"target" text NOT NULL,
	"competency_id" uuid,
	"language_id" uuid,
	"label" text NOT NULL,
	"weight" integer NOT NULL,
	"proposed_level" "rating_level" NOT NULL,
	"anchor_level" text,
	"rationale" text DEFAULT '' NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"limitations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failed" boolean DEFAULT false NOT NULL,
	"confirmed_level" "rating_level",
	"change_reason" text,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "competency_ratings_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "competency_ratings_position" UNIQUE("assessment_id","position"),
	CONSTRAINT "competency_ratings_target" CHECK (("competency_ratings"."target" = 'competency' AND "competency_ratings"."competency_id" IS NOT NULL AND "competency_ratings"."language_id" IS NULL)
        OR ("competency_ratings"."target" = 'language' AND "competency_ratings"."language_id" IS NOT NULL AND "competency_ratings"."competency_id" IS NULL)),
	CONSTRAINT "competency_ratings_weight" CHECK ("competency_ratings"."weight" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "cv_consistency_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"fact_id" text NOT NULL,
	"cv_quote" text NOT NULL,
	"result" "cv_check_result" NOT NULL,
	"transcript_quote" text,
	"transcript_segment_ids" uuid[] DEFAULT '{}' NOT NULL,
	"at_ms" integer,
	"note" text DEFAULT '' NOT NULL,
	"failed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "cv_consistency_checks_workspace_id_id" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "hiring_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"role_id" uuid,
	"version" integer NOT NULL,
	"coverage_threshold" numeric(3, 2),
	"weights" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"must_haves" jsonb,
	"knock_outs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"languages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recruiters_can_edit" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hiring_policies_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "hiring_policies_version" UNIQUE NULLS NOT DISTINCT("workspace_id","role_id","version"),
	CONSTRAINT "hiring_policies_version_positive" CHECK ("hiring_policies"."version" >= 1),
	CONSTRAINT "hiring_policies_threshold" CHECK (("hiring_policies"."role_id" IS NULL) = ("hiring_policies"."coverage_threshold" IS NOT NULL)
        AND ("hiring_policies"."coverage_threshold" IS NULL OR "hiring_policies"."coverage_threshold" BETWEEN 0.1 AND 1))
);
--> statement-breakpoint
CREATE TABLE "policy_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"criterion" text NOT NULL,
	"criterion_id" text NOT NULL,
	"label" text NOT NULL,
	"result" "policy_result" NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failed" boolean DEFAULT false NOT NULL,
	"human_result" "policy_result",
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "policy_checks_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "policy_checks_position" UNIQUE("assessment_id","position"),
	CONSTRAINT "policy_checks_criterion" CHECK ("policy_checks"."criterion" IN ('must_have', 'knock_out'))
);
--> statement-breakpoint
CREATE TABLE "question_bank_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kb_document_id" uuid NOT NULL,
	"chunk_ref" text NOT NULL,
	"key_points" jsonb NOT NULL,
	"version" integer NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_bank_answers_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "question_bank_answers_version" UNIQUE("workspace_id","kb_document_id","chunk_ref","version"),
	CONSTRAINT "question_bank_answers_points" CHECK (jsonb_array_length("question_bank_answers"."key_points") BETWEEN 1 AND 6)
);
--> statement-breakpoint
ALTER TABLE "answer_evaluations" ADD CONSTRAINT "answer_evaluations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_evaluations" ADD CONSTRAINT "answer_evaluations_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_evaluations" ADD CONSTRAINT "answer_evaluations_assessment_fk" FOREIGN KEY ("workspace_id","assessment_id") REFERENCES "public"."assessments"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_reports" ADD CONSTRAINT "assessment_reports_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_reports" ADD CONSTRAINT "assessment_reports_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_reports" ADD CONSTRAINT "assessment_reports_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_reports" ADD CONSTRAINT "assessment_reports_assessment_fk" FOREIGN KEY ("workspace_id","assessment_id") REFERENCES "public"."assessments"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_session_fk" FOREIGN KEY ("workspace_id","session_id") REFERENCES "public"."interview_sessions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_interview_fk" FOREIGN KEY ("workspace_id","interview_id") REFERENCES "public"."interviews"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_application_fk" FOREIGN KEY ("workspace_id","application_id") REFERENCES "public"."applications"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_rubric_version_fk" FOREIGN KEY ("workspace_id","rubric_version_id") REFERENCES "public"."rubric_versions"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_scores" ADD CONSTRAINT "candidate_scores_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_scores" ADD CONSTRAINT "candidate_scores_assessment_fk" FOREIGN KEY ("workspace_id","assessment_id") REFERENCES "public"."assessments"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_scores" ADD CONSTRAINT "candidate_scores_application_fk" FOREIGN KEY ("workspace_id","application_id") REFERENCES "public"."applications"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comparison_summaries" ADD CONSTRAINT "comparison_summaries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comparison_summaries" ADD CONSTRAINT "comparison_summaries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comparison_summaries" ADD CONSTRAINT "comparison_summaries_role_fk" FOREIGN KEY ("workspace_id","role_id") REFERENCES "public"."job_roles"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competency_ratings" ADD CONSTRAINT "competency_ratings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competency_ratings" ADD CONSTRAINT "competency_ratings_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competency_ratings" ADD CONSTRAINT "competency_ratings_assessment_fk" FOREIGN KEY ("workspace_id","assessment_id") REFERENCES "public"."assessments"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competency_ratings" ADD CONSTRAINT "competency_ratings_competency_fk" FOREIGN KEY ("workspace_id","competency_id") REFERENCES "public"."rubric_competencies"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cv_consistency_checks" ADD CONSTRAINT "cv_consistency_checks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cv_consistency_checks" ADD CONSTRAINT "cv_consistency_checks_assessment_fk" FOREIGN KEY ("workspace_id","assessment_id") REFERENCES "public"."assessments"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hiring_policies" ADD CONSTRAINT "hiring_policies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hiring_policies" ADD CONSTRAINT "hiring_policies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hiring_policies" ADD CONSTRAINT "hiring_policies_role_fk" FOREIGN KEY ("workspace_id","role_id") REFERENCES "public"."job_roles"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_checks" ADD CONSTRAINT "policy_checks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_checks" ADD CONSTRAINT "policy_checks_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_checks" ADD CONSTRAINT "policy_checks_assessment_fk" FOREIGN KEY ("workspace_id","assessment_id") REFERENCES "public"."assessments"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank_answers" ADD CONSTRAINT "question_bank_answers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank_answers" ADD CONSTRAINT "question_bank_answers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank_answers" ADD CONSTRAINT "question_bank_answers_document_fk" FOREIGN KEY ("workspace_id","kb_document_id") REFERENCES "public"."kb_documents"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assessments_current_per_session" ON "assessments" USING btree ("session_id") WHERE "assessments"."status" <> 'superseded';--> statement-breakpoint
CREATE INDEX "assessments_application_idx" ON "assessments" USING btree ("workspace_id","application_id","created_at");--> statement-breakpoint
CREATE INDEX "candidate_scores_application_idx" ON "candidate_scores" USING btree ("workspace_id","application_id","kind");--> statement-breakpoint
CREATE INDEX "cv_consistency_checks_assessment_idx" ON "cv_consistency_checks" USING btree ("assessment_id","position");--> statement-breakpoint
-- =============================================================================================
-- Spec 03 (assessment agents), hand-written part: the FKs Drizzle can't express (ON DELETE SET
-- NULL of one column), minimal grants, row-level security and the immutability triggers.
-- Same pattern as 0006/0009/0012/0013: app_user owns no tables, so every policy applies to it.
-- =============================================================================================

ALTER TABLE public.assessments
  ADD CONSTRAINT assessments_workspace_policy_fk FOREIGN KEY (workspace_id, workspace_policy_id)
  REFERENCES public.hiring_policies (workspace_id, id) ON DELETE SET NULL (workspace_policy_id);--> statement-breakpoint
ALTER TABLE public.assessments
  ADD CONSTRAINT assessments_role_policy_fk FOREIGN KEY (workspace_id, role_policy_id)
  REFERENCES public.hiring_policies (workspace_id, id) ON DELETE SET NULL (role_policy_id);--> statement-breakpoint
ALTER TABLE public.assessments
  ADD CONSTRAINT assessments_workflow_run_fk FOREIGN KEY (workspace_id, workflow_run_id)
  REFERENCES public.workflow_runs (workspace_id, id) ON DELETE SET NULL (workflow_run_id);--> statement-breakpoint
ALTER TABLE public.answer_evaluations
  ADD CONSTRAINT answer_evaluations_plan_item_fk FOREIGN KEY (workspace_id, plan_item_id)
  REFERENCES public.interview_plan_items (workspace_id, id) ON DELETE SET NULL (plan_item_id);--> statement-breakpoint
ALTER TABLE public.answer_evaluations
  ADD CONSTRAINT answer_evaluations_suggestion_fk FOREIGN KEY (workspace_id, suggestion_id)
  REFERENCES public.suggested_questions (workspace_id, id) ON DELETE SET NULL (suggestion_id);--> statement-breakpoint
ALTER TABLE public.comparison_summaries
  ADD CONSTRAINT comparison_summaries_workflow_run_fk FOREIGN KEY (workspace_id, workflow_run_id)
  REFERENCES public.workflow_runs (workspace_id, id) ON DELETE SET NULL (workflow_run_id);--> statement-breakpoint

-- Grants: policy versions, question-bank answers and the AI's drafts are append-only; updates are
-- limited to the columns a person's review (or superseding) changes. Deletes happen only through
-- cascades (candidate deletion, practice purge, workspace deletion).
GRANT SELECT, INSERT ON public.hiring_policies TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.question_bank_answers TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, superseded_at, opened_rating_ids, updated_at)
  ON public.assessments TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (human_verdict, human_note, reviewed_by, reviewed_at)
  ON public.answer_evaluations TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.cv_consistency_checks TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (confirmed_level, change_reason, confirmed_by, confirmed_at)
  ON public.competency_ratings TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (human_result, reviewed_by, reviewed_at)
  ON public.policy_checks TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (score, coverage, coverage_threshold, breakdown, knock_out_flags,
  formula_version, policy_version, computed_at) ON public.candidate_scores TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, sections, revision, edited_by, edited_at, approved_by,
  approved_at) ON public.assessment_reports TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (output, workflow_run_id, created_by, created_at)
  ON public.comparison_summaries TO app_user;--> statement-breakpoint

-- Policies: workspace isolation on every new table. Who may read what (assignment, D7, practice
-- ownership) is decided in the services.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'hiring_policies', 'question_bank_answers', 'assessments', 'answer_evaluations',
    'cv_consistency_checks', 'competency_ratings', 'policy_checks', 'candidate_scores',
    'assessment_reports', 'comparison_summaries'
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

-- Policy versions never change (D5, Req 1.3). KV008, for every role including the migrator.
CREATE FUNCTION app.hiring_policies_immutable() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  RAISE EXCEPTION 'policy_version_immutable' USING ERRCODE = 'KV008';
END
$$;--> statement-breakpoint
CREATE TRIGGER hiring_policies_immutable
  BEFORE UPDATE ON public.hiring_policies
  FOR EACH ROW EXECUTE FUNCTION app.hiring_policies_immutable();--> statement-breakpoint

-- Approved reports never change (Req 7.4, D12). KV009: any update of an approved row. Moving a
-- draft to approved is allowed (that update's OLD row isn't approved yet).
CREATE FUNCTION app.assessment_reports_approved_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'report_approved_immutable' USING ERRCODE = 'KV009';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER assessment_reports_approved_guard
  BEFORE UPDATE ON public.assessment_reports
  FOR EACH ROW EXECUTE FUNCTION app.assessment_reports_approved_guard();
