BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- The queue shows work that can be reviewed. The version history and the
-- authorization for status, submit, return and publication stay independent.
CREATE OR REPLACE FUNCTION public.eva_document_review_display_rows(p_org text) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH classified AS (
  SELECT x, v.report,
   CASE WHEN x->>'stage' NOT IN ('RETURNED','APPROVAL','PUBLICATION')
     AND public.eva_review_previously_published(p_org,x->>'customerId',x->>'month',x->'unitIds') THEN 'REVISION'
    ELSE x->>'stage' END AS stage
  FROM public.eva_document_review_rows(p_org) x
  JOIN public.eva_assisted_closing_versions v ON v.organization_id=p_org AND v.id=(x->>'id')::uuid
 )
 SELECT x||jsonb_build_object('reviewStage',x->'stage','stage',stage,
  'pendingReasons',coalesce((SELECT jsonb_agg(reason)
   FROM(SELECT reason FROM jsonb_array_elements_text(coalesce(report->'missing','[]')) reason LIMIT 3) limited),'[]'))
 FROM classified
 WHERE (stage<>'REVISION' OR x->'approvalEligible'='true'::jsonb)
 AND (stage<>'INPUT' OR EXISTS(
  SELECT 1 FROM public.documents d WHERE d.organization_id=p_org AND d.customer_id=x->>'customerId'
   AND x->'unitIds'?d.consumer_unit_id AND d.document_type='INVOICE_DISTRIBUTOR'
   AND d.file_verified AND to_char(d.reference_month,'YYYY-MM')=x->>'month'
 ))
$$;
REVOKE ALL ON FUNCTION public.eva_document_review_display_rows(text) FROM PUBLIC,anon,authenticated,service_role;

NOTIFY pgrst,'reload schema';
COMMIT;

