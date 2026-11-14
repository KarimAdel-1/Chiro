-- Spec 02 (AI engine): grants, row-level security, the ledger's run link and the pgvector columns.
-- Same pattern as 0001/0006: app_user owns no tables, so every policy applies to it.

-- Deleting a run (e.g. with its candidate) keeps the ledger row and clears only the run link, so
-- spend stays attributable to the workspace. Composite, so a row can't point into another workspace.
ALTER TABLE public.llm_usage
  ADD CONSTRAINT llm_usage_run_fk FOREIGN KEY (workspace_id, workflow_run_id)
  REFERENCES public.workflow_runs (workspace_id, id) ON DELETE SET NULL (workflow_run_id);--> statement-breakpoint

-- Grants: the minimum each table needs. The ledger is append-only (Req 3.4).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workflow_runs TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT ON public.llm_usage TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.workspace_ai_limits TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.graph_checkpoints TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.graph_writes TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kb_documents TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kb_chunks TO app_user;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.embedding_cache TO app_user;--> statement-breakpoint

-- Policies: one per table, keyed on the transaction's workspace (withWorkspace()).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'workflow_runs', 'llm_usage', 'workspace_ai_limits', 'graph_checkpoints', 'graph_writes',
    'kb_documents', 'kb_chunks', 'embedding_cache'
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

-- pgvector columns (Req 9.1, decisions.md ADR-022). The extension is created by the superuser
-- bootstrap (infra/postgres/init/01-roles.sql). Where it isn't installed (the embedded test server
-- has no pgvector binaries), the columns are skipped and vector tests skip, unless
-- REQUIRE_VECTOR=1 (CI, which uses the pgvector/pg17 image) makes them fail instead.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE 'ALTER TABLE public.kb_chunks ADD COLUMN embedding vector(1536)';
    EXECUTE 'ALTER TABLE public.embedding_cache ADD COLUMN embedding vector(1536) NOT NULL';
    EXECUTE 'CREATE INDEX kb_chunks_embedding_hnsw_idx ON public.kb_chunks '
            'USING hnsw (embedding vector_cosine_ops)';
  ELSE
    RAISE NOTICE 'pgvector is not installed: kb_chunks.embedding and embedding_cache.embedding were not created';
  END IF;
END
$$;
