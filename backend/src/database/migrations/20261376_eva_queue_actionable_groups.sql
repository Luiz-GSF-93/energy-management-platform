BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';
-- Display classification only. Financial decisions, handoff status and originals stay unchanged.
CREATE FUNCTION public.eva_document_review_display_rows(p_org text) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT x||jsonb_build_object('reviewStage',x->'stage','stage',CASE
  WHEN x->>'stage'<>'RETURNED' AND public.eva_review_previously_published(p_org,x->>'customerId',x->>'month',x->'unitIds') THEN 'REVISION'
  WHEN x->>'stage'='INPUT' AND NOT EXISTS(SELECT 1 FROM public.documents d WHERE d.organization_id=p_org AND d.customer_id=x->>'customerId'
   AND x->'unitIds'?d.consumer_unit_id AND d.document_type='INVOICE_DISTRIBUTOR' AND d.file_verified AND to_char(d.reference_month,'YYYY-MM')=x->>'month') THEN 'DRAFT'
  ELSE x->>'stage' END,
  'pendingReasons',coalesce((SELECT jsonb_agg(reason) FROM(SELECT reason FROM jsonb_array_elements_text(coalesce(v.report->'missing','[]')) reason LIMIT 3)limited),'[]'))
 FROM public.eva_document_review_rows(p_org)x JOIN public.eva_assisted_closing_versions v ON v.organization_id=p_org AND v.id=(x->>'id')::uuid
$$;
REVOKE ALL ON FUNCTION public.eva_document_review_display_rows(text) FROM PUBLIC,anon,authenticated,service_role;
DO $patch$DECLARE d text;old text;BEGIN
 d:=pg_get_functiondef('public.eva_document_review_queue(text,text,text,text,jsonb)'::regprocedure);
 old:='WITH rows AS MATERIALIZED(SELECT x FROM public.eva_document_review_rows(p_org)x)';
 IF position(old IN d)=0 THEN RAISE EXCEPTION 'Review queue source changed';END IF;
 d:=replace(d,old,'WITH rows AS MATERIALIZED(SELECT x FROM public.eva_document_review_display_rows(p_org)x)');
 d:=replace(d,'FROM(SELECT x FROM public.eva_document_review_rows(p_org)x','FROM(SELECT x FROM public.eva_document_review_display_rows(p_org)x');
 old:=$old$'PUBLICATION','REVISION')$old$;
 IF position(old IN d)=0 THEN RAISE EXCEPTION 'Review queue stages changed';END IF;
 d:=replace(d,old,$new$'PUBLICATION','REVISION','DRAFT')$new$);
 d:=replace(d,$old$'input',(SELECT count(*) FROM rows WHERE x->>'stage'='INPUT')$old$,$new$'input',(SELECT count(*) FROM rows WHERE x->>'stage'='INPUT'),'draft',(SELECT count(*) FROM rows WHERE x->>'stage'='DRAFT')$new$);
 -- Status/submit/return still consult the original authorized handoff stage.
 IF position('SELECT x INTO r FROM public.eva_document_review_rows(p_org)x' IN d)=0 OR position('''draft''' IN d)=0 THEN RAISE EXCEPTION 'Review queue handoff/status anchors';END IF;
 EXECUTE d;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;

