-- Tenant isolation, layer 3 (design.md "Row-level security").
-- app_user does not own any table, so every policy below applies to it.
-- RLS is not FORCEd: only the owner (app_migrator) bypasses it, and the owner is used at
-- runtime solely through the narrow SECURITY DEFINER functions at the bottom of this file.

CREATE SCHEMA IF NOT EXISTS app;--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO app_user;--> statement-breakpoint

-- Context helpers. Values are set per transaction by withWorkspace()/withUser().
CREATE FUNCTION app.current_workspace_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;--> statement-breakpoint
CREATE FUNCTION app.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.current_workspace_id() TO app_user;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.current_user_id() TO app_user;--> statement-breakpoint

-- Table privileges for the application role.
GRANT SELECT, UPDATE ON public.users TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspaces TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_memberships TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invitations TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.audit_events TO app_user;--> statement-breakpoint

-- Policies.
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY workspaces_isolation ON public.workspaces
  USING (id = app.current_workspace_id())
  WITH CHECK (id = app.current_workspace_id());--> statement-breakpoint

ALTER TABLE public.workspace_memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY workspace_memberships_isolation ON public.workspace_memberships
  USING (workspace_id = app.current_workspace_id())
  WITH CHECK (workspace_id = app.current_workspace_id());--> statement-breakpoint

ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY invitations_isolation ON public.invitations
  USING (workspace_id = app.current_workspace_id())
  WITH CHECK (workspace_id = app.current_workspace_id());--> statement-breakpoint

ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY audit_events_isolation ON public.audit_events
  USING (workspace_id = app.current_workspace_id())
  WITH CHECK (workspace_id = app.current_workspace_id());--> statement-breakpoint

-- users: visible if it is the current user or a member of the current workspace.
-- Inserts happen only through app.upsert_user(); there is no INSERT grant or policy.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY users_select ON public.users FOR SELECT
  USING (
    id = app.current_user_id()
    OR EXISTS (
      SELECT 1 FROM public.workspace_memberships m
      WHERE m.user_id = users.id AND m.workspace_id = app.current_workspace_id()
    )
  );--> statement-breakpoint
CREATE POLICY users_update_self ON public.users FOR UPDATE
  USING (id = app.current_user_id())
  WITH CHECK (id = app.current_user_id());--> statement-breakpoint

-- Narrow SECURITY DEFINER functions: the only runtime paths that see across workspaces.
-- Each has a pinned search_path and is executable only by app_user. Each has its own test.

CREATE FUNCTION app.upsert_user(p_auth_provider_id text, p_email text, p_display_name text)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.users (auth_provider_id, email, display_name)
  VALUES (p_auth_provider_id, lower(p_email), p_display_name)
  ON CONFLICT (auth_provider_id) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = COALESCE(EXCLUDED.display_name, public.users.display_name),
        updated_at = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE FUNCTION app.list_my_workspaces(p_user_id uuid)
  RETURNS TABLE (workspace_id uuid, name text, slug text, role public.member_role)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
  SELECT w.id, w.name, w.slug, m.role
  FROM public.workspace_memberships m
  JOIN public.workspaces w ON w.id = m.workspace_id
  WHERE m.user_id = p_user_id
  ORDER BY w.name, w.id
$$;--> statement-breakpoint

CREATE FUNCTION app.get_membership(p_user_id uuid, p_workspace_id uuid)
  RETURNS TABLE (membership_id uuid, role public.member_role)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
  SELECT m.id, m.role
  FROM public.workspace_memberships m
  WHERE m.user_id = p_user_id AND m.workspace_id = p_workspace_id
$$;--> statement-breakpoint

CREATE FUNCTION app.find_invitation_by_token_hash(p_token_hash text)
  RETURNS TABLE (
    id uuid, workspace_id uuid, email text, role public.member_role,
    expires_at timestamptz, accepted_at timestamptz, revoked_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
  SELECT i.id, i.workspace_id, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at
  FROM public.invitations i
  WHERE i.token_hash = p_token_hash
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app.upsert_user(text, text, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.list_my_workspaces(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.get_membership(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.find_invitation_by_token_hash(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.upsert_user(text, text, text) TO app_user;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.list_my_workspaces(uuid) TO app_user;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.get_membership(uuid, uuid) TO app_user;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.find_invitation_by_token_hash(text) TO app_user;
