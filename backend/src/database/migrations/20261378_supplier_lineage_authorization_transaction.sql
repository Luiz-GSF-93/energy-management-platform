BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- This RPC revalidates the saved reviewer's current membership through
-- portal_workspace_actor, which uses SELECT ... FOR SHARE. PostgREST runs
-- STABLE RPCs in a read-only transaction, rejecting that authorization lock.
-- Keep the complete function body, grants, SECURITY DEFINER and source checks.
ALTER FUNCTION public.eva_supplier_identity_lineage(text,text,text,text,text) VOLATILE;
NOTIFY pgrst,'reload schema';
COMMIT;
