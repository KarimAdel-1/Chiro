-- Spec 06: scheduled sweeps (practice purge, term cache purge, session sweep, retention) visit
-- every workspace, but app_user sees no workspace without a context. This narrow function
-- returns IDs only, never content; each sweep then works inside withWorkspace(), so RLS still
-- scopes every row it reads or deletes.
CREATE FUNCTION app.list_workspace_ids() RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$ SELECT id FROM public.workspaces ORDER BY id $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.list_workspace_ids() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.list_workspace_ids() TO app_user;
