BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';
DO $patch$
DECLARE d text;old text;replacement text;target oid;dep record;header text;body text;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Review existing portal revisions before invoice optimization';END IF;
 target:='public.portal_invoice_library(text,text,text,text)'::regprocedure;d:=pg_get_functiondef(target);
 old:=$old$  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT i.id$old$;replacement:=$new$  WITH published_sources AS MATERIALIZED(
   SELECT unit_body->>'id' AS unit_id,unit_body->>'documentId' AS document_id,unit_body->>'sourceHash' AS file_hash,v.month
   FROM public.eva_closing_publications p JOIN public.eva_assisted_closing_versions v ON v.id=p.closing_id AND v.organization_id=p_org AND v.payload_hash=p.source_hash
   CROSS JOIN LATERAL jsonb_array_elements(v.report->'units')unit_body
   WHERE p.organization_id=p_org AND p.customer_id=customer AND v.month BETWEEN p_year||'-01' AND p_year||'-12'
    AND (SELECT state FROM public.eva_closing_publication_events WHERE publication_id=p.id ORDER BY sequence DESC LIMIT 1)='PUBLISHED'
    AND (SELECT state FROM public.eva_assisted_closing_events WHERE closing_id=v.id ORDER BY sequence DESC LIMIT 1)='APPROVED'
  ),prepared_sources AS MATERIALIZED(
   SELECT a.document_id,a.source_hash FROM public.calculation_preparation_runs a WHERE a.organization_id=p_org AND a.customer_id=customer AND a.month BETWEEN p_year||'-01' AND p_year||'-12'
    AND EXISTS(SELECT 1 FROM public.calculation_preparation_run_events e WHERE e.run_id=a.id AND e.organization_id=p_org AND e.sequence=2 AND e.state IN('PREPARED','PARTIAL'))
  )
  SELECT coalesce(jsonb_agg(x),'[]') INTO result FROM (SELECT i.id$new$;IF position(old IN d)=0 THEN RAISE EXCEPTION 'Invoice library source requires review';END IF;d:=replace(d,old,replacement);
 old:=$old$   EXISTS(SELECT 1 FROM public.eva_closing_publications p JOIN public.eva_assisted_closing_versions v ON v.id=p.closing_id AND v.organization_id=p_org WHERE p.organization_id=p_org AND p.customer_id=customer AND v.month=i.month AND p.source_hash=v.payload_hash AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.report->'units') j(unit_body) WHERE unit_body->>'id'=i.consumer_unit_id AND unit_body->>'documentId'=i.document_id AND unit_body->>'sourceHash'=i.file_hash) AND (SELECT state FROM public.eva_closing_publication_events WHERE publication_id=p.id ORDER BY sequence DESC LIMIT 1)='PUBLISHED' AND (SELECT state FROM public.eva_assisted_closing_events WHERE closing_id=v.id ORDER BY sequence DESC LIMIT 1)='APPROVED')$old$;replacement:=$new$   EXISTS(SELECT 1 FROM published_sources ps WHERE ps.unit_id=i.consumer_unit_id AND ps.document_id=i.document_id AND ps.file_hash=i.file_hash AND ps.month=i.month)$new$;IF position(old IN d)=0 THEN RAISE EXCEPTION 'Invoice library source requires review';END IF;d:=replace(d,old,replacement);
 old:=$old$   EXISTS(SELECT 1 FROM public.calculation_preparation_runs a WHERE a.organization_id=p_org AND a.document_id=i.document_id AND a.source_hash=i.file_hash AND EXISTS(SELECT 1 FROM public.calculation_preparation_run_events e WHERE e.run_id=a.id AND e.organization_id=p_org AND e.sequence=2 AND e.state IN('PREPARED','PARTIAL')))$old$;replacement:=$new$   EXISTS(SELECT 1 FROM prepared_sources ps WHERE ps.document_id=i.document_id AND ps.source_hash=i.file_hash)$new$;IF position(old IN d)=0 THEN RAISE EXCEPTION 'Invoice library source requires review';END IF;d:=replace(d,old,replacement);
 EXECUTE d;
 d:=pg_get_functiondef(target);header:=left(d,strpos(d,'AS $function$')-1);body:=substr(d,strpos(d,'AS $function$'));
 IF header='' THEN RAISE EXCEPTION 'Review function source format';END IF;
 header:=replace(header,'FUNCTION public.portal_invoice_library(','FUNCTION portal_scope.portal_invoice_library(');
 FOR dep IN SELECT DISTINCT original_name AS name FROM portal_scope.routines LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:]]*[(])','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 FOR dep IN SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='portal_scope' AND c.relkind='v' LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:];,%)]|$)','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 EXECUTE header||body;
 REVOKE ALL ON FUNCTION portal_scope.portal_invoice_library(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_oid=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Scoped publication registry missing';END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
