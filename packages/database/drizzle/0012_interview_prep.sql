CREATE TYPE "public"."interview_status" AS ENUM('scheduled', 'in_progress', 'syncing', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."plan_item_origin" AS ENUM('ai', 'human', 'template', 'seed');--> statement-breakpoint
CREATE TYPE "public"."plan_question_kind" AS ENUM('technical', 'behavioural');--> statement-breakpoint
CREATE TYPE "public"."plan_target_type" AS ENUM('requirement', 'competency');--> statement-breakpoint
CREATE TABLE "interview_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"interview_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interview_participants_interview_user" UNIQUE("interview_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "interview_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"origin" "plan_item_origin" NOT NULL,
	"kind" "plan_question_kind" NOT NULL,
	"ai_question" text,
	"ai_why" text,
	"ai_key_points" jsonb,
	"question" text NOT NULL,
	"why" text DEFAULT '' NOT NULL,
	"key_points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target_type" "plan_target_type" NOT NULL,
	"target_id" uuid NOT NULL,
	"sources" jsonb NOT NULL,
	"priority" smallint DEFAULT 2 NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"edited_by" uuid,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"normalised_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interview_plan_items_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "interview_plan_items_sources" CHECK (jsonb_array_length("interview_plan_items"."sources") >= 1),
	CONSTRAINT "interview_plan_items_priority" CHECK ("interview_plan_items"."priority" BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE "interview_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"interview_id" uuid,
	"application_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"question_count" integer DEFAULT 8 NOT NULL,
	"mix_technical_pct" integer DEFAULT 50 NOT NULL,
	"profile_id" uuid,
	"coverage" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gaps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"carry_over" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generation" jsonb,
	"start_error_code" text,
	"start_error_at" timestamp with time zone,
	"generated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interview_plans_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "interview_plans_revision" CHECK ("interview_plans"."revision" >= 1),
	CONSTRAINT "interview_plans_question_count" CHECK ("interview_plans"."question_count" BETWEEN 3 AND 20),
	CONSTRAINT "interview_plans_mix" CHECK ("interview_plans"."mix_technical_pct" BETWEEN 0 AND 100 AND "interview_plans"."mix_technical_pct" % 10 = 0)
);
--> statement-breakpoint
CREATE TABLE "interview_round_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"default_duration_min" integer NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interview_round_types_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "interview_round_types_workspace_key" UNIQUE("workspace_id","key"),
	CONSTRAINT "interview_round_types_duration" CHECK ("interview_round_types"."default_duration_min" BETWEEN 10 AND 240)
);
--> statement-breakpoint
CREATE TABLE "interviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"rubric_version_id" uuid NOT NULL,
	"round_type" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"planned_duration_min" integer NOT NULL,
	"status" "interview_status" DEFAULT 'scheduled' NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interviews_workspace_id_id" UNIQUE("workspace_id","id"),
	CONSTRAINT "interviews_planned_duration" CHECK ("interviews"."planned_duration_min" BETWEEN 10 AND 240),
	CONSTRAINT "interviews_note_length" CHECK ("interviews"."note" IS NULL OR char_length("interviews"."note") <= 1000)
);
--> statement-breakpoint
ALTER TABLE "interview_participants" ADD CONSTRAINT "interview_participants_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_participants" ADD CONSTRAINT "interview_participants_interview_fk" FOREIGN KEY ("workspace_id","interview_id") REFERENCES "public"."interviews"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_participants" ADD CONSTRAINT "interview_participants_member_fk" FOREIGN KEY ("workspace_id","user_id") REFERENCES "public"."workspace_memberships"("workspace_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_plan_items" ADD CONSTRAINT "interview_plan_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_plan_items" ADD CONSTRAINT "interview_plan_items_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_plan_items" ADD CONSTRAINT "interview_plan_items_plan_fk" FOREIGN KEY ("workspace_id","plan_id") REFERENCES "public"."interview_plans"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_plans" ADD CONSTRAINT "interview_plans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_plans" ADD CONSTRAINT "interview_plans_interview_fk" FOREIGN KEY ("workspace_id","interview_id") REFERENCES "public"."interviews"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_plans" ADD CONSTRAINT "interview_plans_application_fk" FOREIGN KEY ("workspace_id","application_id") REFERENCES "public"."applications"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_round_types" ADD CONSTRAINT "interview_round_types_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_application_fk" FOREIGN KEY ("workspace_id","application_id") REFERENCES "public"."applications"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_rubric_version_fk" FOREIGN KEY ("workspace_id","rubric_version_id") REFERENCES "public"."rubric_versions"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_round_type_fk" FOREIGN KEY ("workspace_id","round_type") REFERENCES "public"."interview_round_types"("workspace_id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "interview_participants_user_idx" ON "interview_participants" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE INDEX "interview_plan_items_plan_idx" ON "interview_plan_items" USING btree ("workspace_id","plan_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "interview_plans_interview_unique" ON "interview_plans" USING btree ("interview_id") WHERE "interview_plans"."interview_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "interview_plans_analysis_unique" ON "interview_plans" USING btree ("application_id") WHERE "interview_plans"."interview_id" IS NULL;--> statement-breakpoint
CREATE INDEX "interview_plans_application_idx" ON "interview_plans" USING btree ("workspace_id","application_id");--> statement-breakpoint
CREATE INDEX "interview_round_types_workspace_position_idx" ON "interview_round_types" USING btree ("workspace_id","position");--> statement-breakpoint
CREATE INDEX "interviews_workspace_scheduled_idx" ON "interviews" USING btree ("workspace_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "interviews_workspace_application_idx" ON "interviews" USING btree ("workspace_id","application_id");--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD CONSTRAINT "candidate_profiles_workspace_id_id" UNIQUE("workspace_id","id");--> statement-breakpoint

-- =============================================================================================
-- Spec 05 (interview prep), hand-written part: the profile FK, grants, row-level security, the
-- interviews guard and rubric-lock triggers, and default round types. Same pattern as 0006/0009:
-- app_user owns no tables, so every policy applies to it.
-- =============================================================================================

-- A plan keeps the profile it read; if the profile goes, only the link is cleared (the plan stays
-- with its workspace). Composite, so a plan can't point at another workspace's profile.
ALTER TABLE public.interview_plans
  ADD CONSTRAINT interview_plans_profile_fk FOREIGN KEY (workspace_id, profile_id)
  REFERENCES public.candidate_profiles (workspace_id, id) ON DELETE SET NULL (profile_id);--> statement-breakpoint
CREATE INDEX interview_plans_profile_idx ON public.interview_plans (workspace_id, profile_id);--> statement-breakpoint

-- Grants: the minimum each table needs. Round types are archived, not deleted; plans and plan
-- items go only by cascade (plan items are soft-deleted).
GRANT SELECT, INSERT, UPDATE ON public.interview_round_types TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.interviews TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.interview_participants TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.interview_plans TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.interview_plan_items TO app_user;--> statement-breakpoint

-- Policies: one per table, keyed on the transaction's workspace (withWorkspace()). Workspace
-- isolation only: who may read plan content is decided in the services (D3), so worker runs
-- without a user can still read and write their workspace's plans.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'interview_round_types', 'interviews', 'interview_participants', 'interview_plans',
    'interview_plan_items'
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

-- interviews_guard (Req 2.3, 2.4, D10).
--   KV002 (INTERVIEW_STARTED): an insert whose status isn't `scheduled`; a change of
--     rubric_version_id once the interview has plan items or isn't `scheduled`; a direct delete
--     of an interview that is neither `scheduled` nor `cancelled`.
--   KV003 (INTERVIEW_CANCELLED): any change to a cancelled row; a move to `cancelled` from any
--     status but `scheduled`.
-- Moves among spec 06's statuses are left to spec 06's trigger. Deletes cascading from a parent
-- (candidate, application, workspace) run at pg_trigger_depth() > 1 and are allowed.
CREATE FUNCTION app.interviews_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'scheduled' THEN
      RAISE EXCEPTION 'interview_not_scheduled' USING ERRCODE = 'KV002';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() = 1 AND OLD.status NOT IN ('scheduled', 'cancelled') THEN
      RAISE EXCEPTION 'interview_started' USING ERRCODE = 'KV002';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'interview_cancelled' USING ERRCODE = 'KV003';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'scheduled' THEN
    RAISE EXCEPTION 'interview_not_cancellable' USING ERRCODE = 'KV003';
  END IF;
  IF NEW.rubric_version_id IS DISTINCT FROM OLD.rubric_version_id AND (
    OLD.status <> 'scheduled' OR EXISTS (
      SELECT 1
      FROM public.interview_plan_items i
      JOIN public.interview_plans p ON p.workspace_id = i.workspace_id AND p.id = i.plan_id
      WHERE p.workspace_id = OLD.workspace_id AND p.interview_id = OLD.id
    )
  ) THEN
    RAISE EXCEPTION 'interview_rubric_version_fixed' USING ERRCODE = 'KV002';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER interviews_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.interviews
  FOR EACH ROW EXECUTE FUNCTION app.interviews_guard();--> statement-breakpoint

-- Rubric lock on create (Req 2.2): whatever path inserts an interview, its rubric version is
-- locked in the same transaction (the 0006 triggers then refuse changes to it).
CREATE FUNCTION app.interviews_lock_rubric() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  UPDATE public.rubric_versions
  SET locked_at = now(), updated_at = now()
  WHERE workspace_id = NEW.workspace_id AND id = NEW.rubric_version_id AND locked_at IS NULL;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER interviews_lock_rubric
  AFTER INSERT ON public.interviews
  FOR EACH ROW EXECUTE FUNCTION app.interviews_lock_rubric();--> statement-breakpoint

-- Default round types for workspaces that already exist (D1).
-- Must match DEFAULT_ROUND_TYPES in packages/shared/src/interviews.ts (a test compares them).
INSERT INTO public.interview_round_types (workspace_id, key, label, default_duration_min, position)
SELECT w.id, r.key, r.label, r.default_duration_min, r.position
FROM public.workspaces w
CROSS JOIN (VALUES
  ('screening', 'Screening', 30, 0),
  ('technical', 'Technical', 60, 1),
  ('behavioural', 'Behavioural', 45, 2),
  ('final', 'Final', 45, 3)
) AS r(key, label, default_duration_min, position)
ON CONFLICT ON CONSTRAINT interview_round_types_workspace_key DO NOTHING;