-- Serialise first sign-ins of the same email (deadlock 40P01 on PostgreSQL 17).
-- Migration 0007 was meant to add this but was committed as an empty file (found 14 Nov 2026,
-- when the 20-way race test failed once in a full run). Concurrent inserts of one new user each
-- took a speculative-insert lock on a different unique index (auth_provider_id, email) and
-- waited for each other. Writers now take a transaction-scoped advisory lock keyed on the email
-- before inserting, so they queue instead. The read-only fast path takes no lock.
CREATE OR REPLACE FUNCTION app.upsert_user(p_auth_provider_id text, p_email text, p_display_name text)
  RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
  AS $$
DECLARE
  v_id uuid;
  v_attempt int := 0;
BEGIN
  LOOP
    v_attempt := v_attempt + 1;

    SELECT id INTO v_id
    FROM public.users
    WHERE auth_provider_id = p_auth_provider_id
      AND email = lower(p_email)
      AND (p_display_name IS NULL OR display_name IS NOT DISTINCT FROM p_display_name);
    IF v_id IS NOT NULL THEN
      RETURN v_id;
    END IF;

    -- Writers for the same email queue here (released at the end of the transaction).
    PERFORM pg_advisory_xact_lock(hashtextextended('app.upsert_user:' || lower(p_email), 0));

    BEGIN
      INSERT INTO public.users (auth_provider_id, email, display_name)
      VALUES (p_auth_provider_id, lower(p_email), p_display_name)
      ON CONFLICT (auth_provider_id) DO UPDATE
        SET email = EXCLUDED.email,
            display_name = COALESCE(EXCLUDED.display_name, public.users.display_name),
            updated_at = now()
      RETURNING id INTO v_id;
      RETURN v_id;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 3
         OR NOT EXISTS (SELECT 1 FROM public.users WHERE auth_provider_id = p_auth_provider_id) THEN
        RAISE;
      END IF;
      -- Same identity was inserted concurrently: loop and take the normal path.
    END;
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.upsert_user(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.upsert_user(text, text, text) TO app_user;
