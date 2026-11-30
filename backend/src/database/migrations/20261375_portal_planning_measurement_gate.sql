BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
-- Avoid planning a measurement history scan when no approved authorization exists.
-- The original eligibility, expiry, revision and finality checks remain inside the query.
DO $patch$
DECLARE d text;old text;replacement text;target oid;dep record;header text;body text;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Review portal source revisions before planning optimization';END IF;
 target:='public.energy_forecast_client_sources(text,text,text)'::regprocedure;
 d:=pg_get_functiondef(target);
 old:=$old$'ccee',(SELECT$old$;
 replacement:=$new$'ccee',CASE WHEN EXISTS(SELECT 1 FROM public.ccee_unit_authorizations permitted WHERE permitted.organization_id=p_org AND permitted.customer_id=customer AND permitted.consumer_unit_id=u.id AND permitted.status='APPROVED' AND permitted.reviewed_at IS NOT NULL AND permitted.measurement_basis='NO_LOSSES' AND permitted.service_scope?'MEASUREMENTS') THEN(SELECT$new$;
 IF position(old IN d)=0 OR position(')q)) ORDER BY u.name,u.id)' IN d)=0 THEN RAISE EXCEPTION 'Review planning measurement source';END IF;
 d:=replace(d,old,replacement);d:=replace(d,')q)) ORDER BY u.name,u.id)',')q) ELSE ''[]''::jsonb END) ORDER BY u.name,u.id)');
 EXECUTE d;
 -- Rebuild the matching private implementation before updating its fingerprint.
 -- Use the existing compiler rules.
 -- Never update hashes without rebuilding the matching scoped implementation.
 d:=pg_get_functiondef(target);header:=left(d,strpos(d,'AS $function$')-1);body:=substr(d,strpos(d,'AS $function$'));
 IF header='' THEN RAISE EXCEPTION 'Review function source format';END IF;
 header:=replace(header,'FUNCTION public.energy_forecast_client_sources(','FUNCTION portal_scope.energy_forecast_client_sources(');
 FOR dep IN SELECT DISTINCT original_name AS name FROM portal_scope.routines LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:]]*[(])','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 FOR dep IN SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='portal_scope' AND c.relkind='v' LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:];,%)]|$)','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 EXECUTE header||body;
 REVOKE ALL ON FUNCTION portal_scope.energy_forecast_client_sources(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_oid=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Scoped publication registry missing';END IF;

END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
