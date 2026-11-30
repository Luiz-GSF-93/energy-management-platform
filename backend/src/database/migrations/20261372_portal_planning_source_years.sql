BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
-- Skip years without candidate sources. The existing financial reader remains
-- responsible for approval, revocation, source integrity and authorized units.
DO $patch$
DECLARE d text;old text;replacement text;target oid;dep record;header text;body text;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Review portal source revisions before planning optimization';END IF;
 target:='public.energy_forecast_client_sources(text,text,text)'::regprocedure;
 d:=pg_get_functiondef(target);
 old:=$old$ FOR y IN extract(year FROM current_date)::integer-3..extract(year FROM current_date)::integer LOOP$old$;
 replacement:=$new$ FOR y IN SELECT DISTINCT candidate_year FROM (
  SELECT left(v.month,4)::integer AS candidate_year
  FROM public.eva_closing_publications p JOIN public.eva_assisted_closing_versions v ON v.id=p.closing_id AND v.organization_id=p.organization_id AND v.payload_hash=p.source_hash
  WHERE p.organization_id=p_org AND p.customer_id=customer AND v.month~'^20[0-9]{2}-(0[1-9]|1[0-2])$'
  UNION ALL
  SELECT extract(year FROM f.month)::integer FROM public.monthly_energy_settlements f WHERE f.organization_id=p_org AND f.customer_id=customer
 ) years WHERE candidate_year BETWEEN extract(year FROM current_date)::integer-3 AND extract(year FROM current_date)::integer ORDER BY candidate_year LOOP$new$;
 IF position(old IN d)=0 THEN RAISE EXCEPTION 'Review planning reader before optimization';END IF;
 EXECUTE replace(d,old,replacement);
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
