BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
-- Keep publication integrity and live access checks; select the latest version
-- independently for every unit, including a later revocation of that unit.
DO $patch$
DECLARE d text;old text;replacement text;target oid;dep record;header text;body text;declarations text;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Review existing portal source revisions before applying unit selection';END IF;
 target:='public.read_eva_published_components(text,text,text,boolean,boolean,text,text,text)'::regprocedure;
 d:=pg_get_functiondef(target);
 old:=$old$WITH latest AS (
  SELECT DISTINCT ON(x#>>'{projection,customerId}',x#>>'{projection,month}') x FROM jsonb_array_elements(pubs)x
  ORDER BY x#>>'{projection,customerId}',x#>>'{projection,month}',(x->>'publishedAt')::timestamptz DESC,x->>'id' DESC
 )$old$;
 replacement:=$new$WITH latest AS (
  SELECT DISTINCT ON(x#>>'{projection,customerId}',x#>>'{projection,month}',unit_body->>'id') x,unit_body AS selected_unit
  FROM jsonb_array_elements(pubs)x
  JOIN public.eva_assisted_closing_versions source_version ON source_version.id=(x->>'closingId')::uuid AND source_version.organization_id=p_org AND source_version.payload_hash=x->>'sourceHash'
  CROSS JOIN LATERAL jsonb_array_elements(source_version.report->'units')unit_body
  ORDER BY x#>>'{projection,customerId}',x#>>'{projection,month}',unit_body->>'id',(x->>'publishedAt')::timestamptz DESC,x->>'id' DESC
 )$new$;
 IF position(old IN d)=0 OR position('CROSS JOIN LATERAL jsonb_array_elements(v.report->''units'')u' IN d)=0 THEN RAISE EXCEPTION 'Review published component source before unit selection';END IF;
 d:=replace(d,old,replacement);
 d:=replace(d,'CROSS JOIN LATERAL jsonb_array_elements(v.report->''units'')u','CROSS JOIN LATERAL (SELECT latest.selected_unit AS u) chosen_unit');
 d:=replace(d,'f.customer_id=v.customer_id AND to_char(f.month','f.customer_id=v.customer_id AND f.consumer_unit_id=u->>''id'' AND to_char(f.month');
 EXECUTE d;
 -- Rebuild this one audited scoped copy using the existing compiler rules.
 -- Never update hashes without rebuilding the matching scoped implementation.
 d:=pg_get_functiondef(target);header:=left(d,strpos(d,'AS $function$')-1);body:=substr(d,strpos(d,'AS $function$'));
 IF header='' THEN RAISE EXCEPTION 'Review function source format';END IF;
 header:=replace(header,'FUNCTION public.read_eva_published_components(','FUNCTION portal_scope.read_eva_published_components(');
 FOR dep IN SELECT DISTINCT original_name AS name FROM portal_scope.routines LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:]]*[(])','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 FOR dep IN SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='portal_scope' AND c.relkind='v' LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:];,%)]|$)','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 EXECUTE header||body;
 REVOKE ALL ON FUNCTION portal_scope.read_eva_published_components(text,text,text,boolean,boolean,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_oid=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Scoped publication registry missing';END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
