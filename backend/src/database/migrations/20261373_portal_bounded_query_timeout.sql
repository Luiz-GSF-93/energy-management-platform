-- PostgREST's inherited 8s deadline interrupts legitimate scoped annual reads.
-- Bound this service-only gateway to 25s; preserve its body, ACL and tenant gates.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
DO $$
DECLARE fn oid:='public.portal_scoped_rpc(text,text,text,text,text,text,jsonb)'::regprocedure;
BEGIN
 IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=fn) OR has_function_privilege('anon',fn,'EXECUTE') OR has_function_privilege('authenticated',fn,'EXECUTE') OR NOT has_function_privilege('service_role',fn,'EXECUTE') THEN RAISE EXCEPTION 'Review existing portal gateway access';END IF;
 IF EXISTS(SELECT 1 FROM portal_scope.routines WHERE original_oid=fn) THEN RAISE EXCEPTION 'Review tracked portal gateway before configuration change';END IF;
 ALTER FUNCTION public.portal_scoped_rpc(text,text,text,text,text,text,jsonb) SET statement_timeout TO '25s';
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
