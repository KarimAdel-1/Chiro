-- ADR-032: the final transcript made from the recording can be replaced (a rerun). The app may
-- delete those rows only; live rows stay append-only (a restrictive policy on top of the tenant one).
GRANT DELETE ON public.transcript_segments TO app_user;--> statement-breakpoint
CREATE POLICY transcript_segments_delete_recording_only ON public.transcript_segments
  AS RESTRICTIVE FOR DELETE TO app_user
  USING (source = 'recording');
