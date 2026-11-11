-- Auth schema access (ADR-005). The auth library connects as app_user and needs full DML on
-- its own tables. These tables are not tenant-owned, so they have no RLS. No other code reads them.
GRANT USAGE ON SCHEMA auth TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO app_user;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA auth
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;--> statement-breakpoint

-- One account per (provider, provider account): stops duplicate links for the same identity.
CREATE UNIQUE INDEX auth_account_provider_account_uq
  ON auth.account (provider_id, account_id);--> statement-breakpoint

-- upsert_user runs on every authenticated request (resolveUser). The fast path returns the
-- existing ID without writing when nothing changed, so a normal request causes no row update
-- (no write amplification, no WAL churn, no row-lock contention).
CREATE OR REPLACE FUNCTION app.upsert_user(p_auth_provider_id text, p_email text, p_display_name text)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id
  FROM public.users
  WHERE auth_provider_id = p_auth_provider_id
    AND email = lower(p_email)
    AND (p_display_name IS NULL OR display_name IS NOT DISTINCT FROM p_display_name);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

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
-- CREATE OR REPLACE keeps existing grants; restate them so this migration is self-describing.
REVOKE ALL ON FUNCTION app.upsert_user(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.upsert_user(text, text, text) TO app_user;
