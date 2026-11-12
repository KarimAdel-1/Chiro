-- Fix a race on first sign-in. Right after sign-up, several requests resolve the same new user
-- at once. `ON CONFLICT (auth_provider_id)` only arbitrates that constraint, so a concurrent
-- loser can hit the `users_email_unique` index first and raise unique_violation, which the app
-- reported as "email linked to a different account".
-- Now: on unique_violation, if a row for THIS identity exists, a concurrent sign-in won, so
-- retry (the fast path or ON CONFLICT then applies). If not, a different identity really owns
-- the email, so re-raise (accounts are never merged silently). Bounded to 3 attempts.
-- The fast path (no write when nothing changed) is unchanged and never enters the exception block.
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
