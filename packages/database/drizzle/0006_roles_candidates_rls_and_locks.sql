-- Spec 04 (roles & candidates): row-level security, grants, rubric locking and default stages.
-- Same pattern as 0001: app_user owns no tables, so every policy applies to it.

-- Grants: the minimum each table needs. History tables are append-only.
GRANT SELECT, INSERT, UPDATE ON public.pipeline_stages TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.job_roles TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.job_role_hiring_managers TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_requirements TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.rubric_versions TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rubric_competencies TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candidates TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.candidate_documents TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.candidate_profiles TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.applications TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.stage_changes TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.application_notes TO app_user;--> statement-breakpoint

-- Policies: one per table, keyed on the transaction's workspace (withWorkspace()).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'pipeline_stages', 'job_roles', 'job_role_hiring_managers', 'job_requirements',
    'rubric_versions', 'rubric_competencies', 'candidates', 'candidate_documents',
    'candidate_profiles', 'applications', 'stage_changes', 'application_notes'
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

-- Rubric locking (Req 4.3). Once an interview uses a version (locked_at set), neither the version
-- nor its competencies can change. Errors use SQLSTATE KV001, mapped to RUBRIC_LOCKED.
-- pg_trigger_depth() = 1 means a direct statement; deletes cascading from a parent (e.g. a
-- workspace being deleted) run at a deeper level and are allowed.
CREATE FUNCTION app.rubric_versions_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.locked_at IS NOT NULL AND pg_trigger_depth() = 1 THEN
      RAISE EXCEPTION 'rubric_version_locked' USING ERRCODE = 'KV001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'rubric_version_locked' USING ERRCODE = 'KV001';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER rubric_versions_guard
  BEFORE UPDATE OR DELETE ON public.rubric_versions
  FOR EACH ROW EXECUTE FUNCTION app.rubric_versions_guard();--> statement-breakpoint

CREATE FUNCTION app.rubric_competencies_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public
  AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND EXISTS (
    SELECT 1 FROM public.rubric_versions v
    WHERE v.id = OLD.rubric_version_id AND v.locked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'rubric_version_locked' USING ERRCODE = 'KV001';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND EXISTS (
    SELECT 1 FROM public.rubric_versions v
    WHERE v.id = NEW.rubric_version_id AND v.locked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'rubric_version_locked' USING ERRCODE = 'KV001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$$;--> statement-breakpoint
CREATE TRIGGER rubric_competencies_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.rubric_competencies
  FOR EACH ROW EXECUTE FUNCTION app.rubric_competencies_guard();--> statement-breakpoint

-- Default pipeline stages for workspaces that already exist (Req 10.1, decision D1).
-- Must match DEFAULT_STAGES in packages/shared/src/pipeline.ts (a test compares them).
INSERT INTO public.pipeline_stages (workspace_id, key, label, position, kind)
SELECT w.id, s.key, s.label, s.position, s.kind::public.stage_kind
FROM public.workspaces w
CROSS JOIN (VALUES
  ('applied', 'Applied', 0, 'active'),
  ('screening', 'Screening', 1, 'active'),
  ('interview', 'Interview', 2, 'active'),
  ('assessment', 'Assessment', 3, 'active'),
  ('offer', 'Offer', 4, 'active'),
  ('hired', 'Hired', 5, 'hired'),
  ('not_selected', 'Not selected', 6, 'closed'),
  ('withdrawn', 'Withdrawn', 7, 'closed')
) AS s(key, label, position, kind)
ON CONFLICT ON CONSTRAINT pipeline_stages_workspace_key DO NOTHING;
