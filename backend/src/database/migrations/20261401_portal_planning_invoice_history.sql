BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Keep the indexed document/hash and final publication checks of the single
-- invoice reader, and fetch at most one verified OCR source per quarter.
CREATE OR REPLACE FUNCTION public.portal_planning_invoice_history(p_org text,p_customer text,p_unit text,p_pubs jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 candidate record;
 source jsonb;
 sources jsonb:='[]';
 used_quarters text[]:=ARRAY[]::text[];
 quarter_key text;
BEGIN
 IF jsonb_typeof(p_pubs) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Published planning references required' USING ERRCODE='22023';END IF;
 FOR candidate IN
  SELECT p.id,p.closing_id,p.source_hash,p.created_at,x->>'month' AS month FROM jsonb_array_elements(p_pubs)x
  JOIN public.eva_closing_publications p ON p.id::text=x->>'publicationId' AND p.source_hash=x->>'sourceHash' AND p.organization_id=p_org AND p.customer_id=p_customer
  WHERE x->>'unitId'=p_unit AND x->>'customerId'=p_customer ORDER BY x->>'month' DESC,p.created_at DESC
 LOOP
  quarter_key:=substring(candidate.month,1,4)||'-'||(((substring(candidate.month,6,2)::integer-1)/3)+1);
  IF quarter_key=ANY(used_quarters) THEN CONTINUE;END IF;
  SELECT jsonb_build_object('documentId',d.id,'fileHash',d.file_hash,'month',v.month,'publicationId',candidate.id,
   'publicationHash',candidate.source_hash,'publishedAt',candidate.created_at,'raw',r.raw_result) INTO source
  FROM public.portal_closing_unit_facts f
  JOIN public.eva_assisted_closing_versions v ON v.organization_id=p_org AND v.id=candidate.closing_id AND v.payload_hash=candidate.source_hash AND v.month=candidate.month
  JOIN public.documents d ON d.organization_id=p_org AND d.customer_id=p_customer AND d.consumer_unit_id=p_unit AND d.id=f.unit_body->>'documentId' AND d.file_hash=f.unit_body->>'sourceHash' AND d.file_verified
  JOIN public.document_ocr_jobs j ON j.organization_id=p_org AND j.document_id=d.id AND j.file_hash=d.file_hash AND j.state='SUCCEEDED'
  JOIN public.document_ocr_results r ON r.organization_id=p_org AND r.document_id=d.id AND r.file_hash=d.file_hash AND r.job_id=j.id
  WHERE f.organization_id=p_org AND f.customer_id=p_customer AND f.unit_id=p_unit AND f.closing_id=candidate.closing_id AND f.source_hash=candidate.source_hash AND f.unit_body->>'id'=p_unit
  ORDER BY j.created_at DESC LIMIT 1;
  IF FOUND THEN
   sources:=sources||jsonb_build_array(source);
   used_quarters:=array_append(used_quarters,quarter_key);
   EXIT WHEN cardinality(used_quarters)>=8;
  END IF;
 END LOOP;
 RETURN sources;
END$$;
REVOKE ALL ON FUNCTION public.portal_planning_invoice_history(text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
 target oid;
 name text;
 definition text;
 source text;
 header text;
 body text;
 dependency record;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN
  RAISE EXCEPTION 'Review portal source revisions before expanding invoice history';
 END IF;
 target:='public.portal_planning_invoice_history(text,text,text,jsonb)'::regprocedure;
 INSERT INTO portal_scope.routines(original_oid,original_name,source_hash,root)
 VALUES(target,'portal_planning_invoice_history',portal_scope.function_signature(target),false)
 ON CONFLICT(original_oid) DO UPDATE SET source_hash=excluded.source_hash;

 target:='public.energy_forecast_client_sources(text,text,text)'::regprocedure;
 source:=pg_get_functiondef(target);
 IF position('public.portal_planning_invoice_history(p_org,customer,u.id,pubs) AS sources' IN source)=0 THEN
  IF position('''invoice'',invoice.source,' IN source)=0 OR position('public.portal_planning_invoice_reference(p_org,customer,u.id,pubs) AS source' IN source)=0 THEN
   RAISE EXCEPTION 'Unexpected planning source projection';
  END IF;
  source:=replace(source,'''invoice'',invoice.source,','''invoice'',invoice.sources->0,''invoices'',invoice.sources,');
  source:=replace(source,'public.portal_planning_invoice_reference(p_org,customer,u.id,pubs) AS source','public.portal_planning_invoice_history(p_org,customer,u.id,pubs) AS sources');
  EXECUTE source;
 END IF;

 FOREACH name IN ARRAY ARRAY['portal_planning_invoice_history','energy_forecast_client_sources'] LOOP
  SELECT p.oid INTO STRICT target FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=name;
  definition:=pg_get_functiondef(target);
  header:=left(definition,strpos(definition,'AS $function$')-1);
  body:=substr(definition,strpos(definition,'AS $function$'));
  IF header='' THEN RAISE EXCEPTION 'Unexpected scoped function definition';END IF;
  header:=replace(header,'FUNCTION public.'||name||'(','FUNCTION portal_scope.'||name||'(');
  FOR dependency IN SELECT DISTINCT original_name AS name FROM portal_scope.routines LOOP
   body:=regexp_replace(body,'public[.]'||dependency.name||'([[:space:]]*[(])','portal_scope.'||dependency.name||'\1','g');
  END LOOP;
  FOR dependency IN SELECT relname AS name FROM pg_class WHERE relnamespace='portal_scope'::regnamespace AND relkind='v' LOOP
   body:=regexp_replace(body,'public[.]'||dependency.name||'([[:space:];,%)]|$)','portal_scope.'||dependency.name||'\1','g');
  END LOOP;
  EXECUTE header||body;
  EXECUTE format('REVOKE ALL ON FUNCTION portal_scope.%I(%s) FROM PUBLIC,anon,authenticated,service_role',name,(SELECT oidvectortypes(proargtypes) FROM pg_proc WHERE oid=target));
  UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(target) WHERE original_oid=target;
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
