-- Synchronize only the reviewed 1385 projection; preserve the fail-closed gateway.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s';
DO $repair$
DECLARE target oid:='public.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text)'::regprocedure;
 original text; previous text; candidate text; header text; body text; dep record; pass integer; expected text;
 marker text:='jsonb_build_object(''unitContext''';
 addition text:=$patch$jsonb_build_object('publishedEstimates',coalesce((SELECT ef.estimates FROM public.portal_closing_estimate_facts ef WHERE ef.organization_id=v.organization_id AND ef.customer_id=v.customer_id AND ef.closing_id=v.id AND ef.source_hash=v.payload_hash AND ef.unit_id=unit->>'id'),'[]'), 'unitContext'$patch$;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.original_oid<>target AND r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Unreviewed portal source revision' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM portal_scope.routines WHERE original_oid=target AND root AND original_name='read_portal_financial_components_v2') THEN RAISE EXCEPTION 'Missing scoped financial reader' USING ERRCODE='55000';END IF;
 original:=pg_get_functiondef(target);
 IF (length(original)-length(replace(original,addition,'')))/length(addition)<>1 THEN RAISE EXCEPTION 'Review published estimate projection' USING ERRCODE='55000'; END IF;
 previous:=replace(original,addition,marker);
 -- First prove that reverting precisely 1385 reproduces the existing private reader.
 -- Then rebuild with the new relation routed through an equally restricted view.
 FOR pass IN 1..2 LOOP
 candidate:=CASE WHEN pass=1 THEN previous ELSE original END;
 header:=left(candidate,strpos(candidate,'AS $function$')-1);body:=substr(candidate,strpos(candidate,'AS $function$'));
 IF header='' THEN RAISE EXCEPTION 'Unexpected reader definition' USING ERRCODE='55000'; END IF;
 header:=replace(header,'FUNCTION public.read_portal_financial_components_v2(','FUNCTION portal_scope.read_portal_financial_components_v2(');
 FOR dep IN SELECT DISTINCT original_name AS name FROM portal_scope.routines LOOP
 body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:]]*[(])','portal_scope.'||dep.name||'\1','g'); END LOOP;
 FOR dep IN SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='portal_scope' AND c.relkind='v' LOOP
 body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:];,%)]|$)','portal_scope.'||dep.name||'\1','g'); END LOOP;
 IF pass=1 THEN
 expected:=pg_get_functiondef('portal_scope.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text)'::regprocedure);
 IF header||body IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Private reader has additional changes' USING ERRCODE='55000'; END IF;
 EXECUTE 'CREATE VIEW portal_scope.portal_closing_estimate_facts WITH(security_barrier=true) AS SELECT f.* FROM public.portal_closing_estimate_facts f WHERE portal_scope.row_allowed(f.organization_id,f.customer_id,f.unit_id,true,true,false) WITH LOCAL CHECK OPTION';
 EXECUTE 'REVOKE ALL ON portal_scope.portal_closing_estimate_facts FROM PUBLIC,anon,authenticated,service_role';
 ELSE
 IF position('public.portal_closing_estimate_facts' IN body)>0 OR position('portal_scope.portal_closing_estimate_facts' IN body)=0 THEN RAISE EXCEPTION 'Estimate relation not scoped' USING ERRCODE='55000'; END IF;
 EXECUTE header||body;
 END IF;
 END LOOP;
 REVOKE ALL ON FUNCTION portal_scope.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_oid=target;
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Portal runtime remains out of sync' USING ERRCODE='55000'; END IF;
END $repair$;
NOTIFY pgrst,'reload schema';
COMMIT;
