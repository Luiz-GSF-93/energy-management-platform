BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
-- Show an exact preserved report after a read-only source conflict, using the
-- existing tracking projection. No worker state or financial decision is changed.
CREATE FUNCTION public.eva_intake_preserved_source_conflict(p_org text,p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM (SELECT event,body FROM public.eva_automatic_intake_events a
   WHERE a.organization_id=p_org AND a.intake_id=p_id ORDER BY a.sequence DESC LIMIT 1) last_event
  WHERE last_event.event='review' AND last_event.body#>>'{diagnostic,stage}'='SOURCE_CHECK'
  AND last_event.body#>>'{diagnostic,code}'='SOURCE_REVIEW_REQUIRED'
  AND last_event.body#>>'{diagnostic,cause}'='HTTP_409'
 );
$$;
REVOKE ALL ON FUNCTION public.eva_intake_preserved_source_conflict(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.eva_intake_prepared_completions(p_org text,p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF p_org IS NULL OR length(btrim(p_org))=0 OR p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 100 OR EXISTS(SELECT 1 FROM unnest(p_ids)x WHERE x IS NULL) OR (SELECT count(DISTINCT x) FROM unnest(p_ids)x)<>cardinality(p_ids) THEN RAISE EXCEPTION 'Invalid tracking scope' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'closingId',v.id,'preparedAt',v.created_at,'stage',e.state,'eligible',v.report->'approvalEligible','missing',coalesce(v.report->'missing','[]'::jsonb),'reason',CASE WHEN e.state='REJECTED' THEN e.note END) ORDER BY i.id),'[]') INTO result
 FROM public.eva_automatic_intakes i
 JOIN public.documents d ON d.organization_id=i.organization_id AND d.id=i.document_id AND d.customer_id=i.customer_id AND d.consumer_unit_id=i.unit_id AND to_char(d.reference_month,'YYYY-MM')=i.month AND d.file_verified AND d.file_hash=i.file_hash AND d.document_type='INVOICE_DISTRIBUTOR'
 JOIN public.customers c ON c.organization_id=i.organization_id AND c.id=i.customer_id AND c.status='ACTIVE' AND c.deleted_at IS NULL
 JOIN public.consumer_units u ON u.organization_id=i.organization_id AND u.id=i.unit_id AND u.customer_id=i.customer_id AND u.status='ACTIVE'
 JOIN LATERAL(SELECT r.* FROM public.eva_assisted_closing_versions r WHERE r.organization_id=i.organization_id AND r.customer_id=i.customer_id AND r.month=i.month AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.report->'units')x WHERE x->>'id'=i.unit_id) ORDER BY r.version DESC,r.created_at DESC,r.id DESC LIMIT 1)v ON true
 JOIN LATERAL(SELECT a.state,a.note FROM public.eva_assisted_closing_events a WHERE a.organization_id=i.organization_id AND a.closing_id=v.id ORDER BY a.sequence DESC LIMIT 1)e ON true
 WHERE i.organization_id=p_org AND i.id=ANY(p_ids) AND (
  i.state='UNKNOWN' OR (
   i.state='REVIEW_REQUIRED' AND i.external IS FALSE AND i.closing_id IS NOT NULL
   AND i.proof->>'state'='MATCH' AND e.state IN('READY_FOR_REVIEW','INCOMPLETE','REJECTED','APPROVED')
   AND EXISTS(SELECT 1 FROM public.document_ocr_jobs j WHERE j.organization_id=i.organization_id AND j.document_id=d.id AND j.file_hash=i.file_hash AND j.state='SUCCEEDED')
   AND public.eva_intake_preserved_source_conflict(i.organization_id,i.id)
  )
 ) AND i.lease_token IS NULL AND i.document_type='INVOICE_DISTRIBUTOR'
 AND e.state IN('READY_FOR_REVIEW','INCOMPLETE','REJECTED','APPROVED')
 AND (SELECT count(*) FROM jsonb_array_elements(v.report->'units')x WHERE x->>'id'=i.unit_id)=1
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.report->'units')x WHERE x->>'id'=i.unit_id AND x->>'documentId'=i.document_id::text AND x->>'sourceHash'=i.file_hash)
 AND NOT EXISTS(SELECT 1 FROM public.eva_manual_preparations m WHERE m.organization_id=i.organization_id AND m.customer_id=i.customer_id AND m.month=i.month AND (m.consumer_unit_id=i.unit_id OR m.scope_kind='CUSTOMER') AND m.state IN('QUEUED','RUNNING'));
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION public.eva_intake_prepared_completions(text,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.eva_intake_prepared_completions(text,uuid[]) TO service_role;
CREATE OR REPLACE FUNCTION public.eva_intake_published_completions(p_org text,p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF p_org IS NULL OR length(btrim(p_org))=0 OR p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 100 OR EXISTS(SELECT 1 FROM unnest(p_ids)x WHERE x IS NULL) OR (SELECT count(DISTINCT x) FROM unnest(p_ids)x)<>cardinality(p_ids) THEN RAISE EXCEPTION 'Invalid completion scope' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'closingId',v.id,'publicationId',p.id,'publishedAt',p.created_at) ORDER BY i.id),'[]') INTO result
 FROM public.eva_automatic_intakes i
 JOIN public.documents d ON d.organization_id=i.organization_id AND d.id=i.document_id AND d.customer_id=i.customer_id AND d.consumer_unit_id=i.unit_id AND d.file_verified AND d.file_hash=i.file_hash AND d.document_type='INVOICE_DISTRIBUTOR'
 JOIN public.customers c ON c.organization_id=i.organization_id AND c.id=i.customer_id AND c.status='ACTIVE' AND c.deleted_at IS NULL
 JOIN public.consumer_units u ON u.organization_id=i.organization_id AND u.id=i.unit_id AND u.customer_id=i.customer_id AND u.status='ACTIVE'
 JOIN public.eva_assisted_closing_versions v ON v.organization_id=i.organization_id AND v.customer_id=i.customer_id AND v.month=i.month
 JOIN public.eva_closing_publications p ON p.organization_id=v.organization_id AND p.customer_id=v.customer_id AND p.closing_id=v.id AND p.source_hash=v.payload_hash
 JOIN public.eva_assisted_closing_events a ON a.id=p.approval_event_id AND a.organization_id=v.organization_id AND a.closing_id=v.id AND a.state='APPROVED'
 WHERE i.organization_id=p_org AND i.id=ANY(p_ids) AND i.document_type='INVOICE_DISTRIBUTOR' AND i.document_id IS NOT NULL AND i.lease_token IS NULL AND (
  i.state IN('UNKNOWN','AWAITING_SOURCES','PROPOSAL_READY') OR (
   i.state='REVIEW_REQUIRED' AND i.external IS FALSE AND i.closing_id IS NOT NULL AND i.proof->>'state'='MATCH'
   AND EXISTS(SELECT 1 FROM public.document_ocr_jobs j WHERE j.organization_id=i.organization_id AND j.document_id=d.id AND j.file_hash=i.file_hash AND j.state='SUCCEEDED')
   AND public.eva_intake_preserved_source_conflict(i.organization_id,i.id)
  )
 )
 AND a.id=(SELECT e.id FROM public.eva_assisted_closing_events e WHERE e.organization_id=v.organization_id AND e.closing_id=v.id ORDER BY e.sequence DESC LIMIT 1)
 AND (SELECT e.state FROM public.eva_closing_publication_events e WHERE e.organization_id=p.organization_id AND e.publication_id=p.id ORDER BY e.sequence DESC LIMIT 1)='PUBLISHED'
 AND (SELECT count(*) FROM jsonb_array_elements(v.report->'units')x WHERE x->>'id'=i.unit_id)=1
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.report->'units')x WHERE x->>'id'=i.unit_id AND x->>'documentId'=i.document_id::text AND x->>'sourceHash'=i.file_hash)
 AND NOT EXISTS(SELECT 1 FROM public.eva_assisted_closing_versions newer WHERE newer.organization_id=v.organization_id AND newer.customer_id=v.customer_id AND newer.month=v.month AND newer.version>v.version
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(newer.report->'units') AS unit WHERE unit->>'id'=i.unit_id)
   AND (SELECT e.state FROM public.eva_assisted_closing_events e WHERE e.organization_id=newer.organization_id AND e.closing_id=newer.id ORDER BY e.sequence DESC LIMIT 1)='APPROVED');
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION public.eva_intake_published_completions(text,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.eva_intake_published_completions(text,uuid[]) TO service_role;
-- The added REVIEW_REQUIRED path applies solely to internal submissions.
-- Retain the audited Portal SQL and reconcile only this exact source revision.
DO $sync$
DECLARE
 target oid:='public.eva_intake_published_completions(text,uuid[])'::regprocedure;
 scoped oid:='portal_scope.eva_intake_published_completions(text,uuid[])'::regprocedure;
 internal_clause text:=$internal$AND i.lease_token IS NULL AND ( i.state IN('UNKNOWN','AWAITING_SOURCES','PROPOSAL_READY') OR ( i.state='REVIEW_REQUIRED' AND i.external IS FALSE AND i.closing_id IS NOT NULL AND i.proof->>'state'='MATCH' AND EXISTS(SELECT 1 FROM public.document_ocr_jobs j WHERE j.organization_id=i.organization_id AND j.document_id=d.id AND j.file_hash=i.file_hash AND j.state='SUCCEEDED') AND public.eva_intake_preserved_source_conflict(i.organization_id,i.id) ) )$internal$;
 portal_clause text:=$portal$AND i.lease_token IS NULL AND i.state IN('UNKNOWN','AWAITING_SOURCES','PROPOSAL_READY')$portal$;
 public_body text;
 scoped_body text;
BEGIN
 SELECT regexp_replace(prosrc,'[[:space:]]+',' ','g') INTO STRICT public_body FROM pg_proc WHERE oid=target;
 SELECT replace(regexp_replace(prosrc,'[[:space:]]+',' ','g'),'portal_scope.','public.') INTO STRICT scoped_body FROM pg_proc WHERE oid=scoped;
 IF NOT EXISTS(SELECT 1 FROM portal_scope.routines WHERE original_oid=target AND root AND original_name='eva_intake_published_completions')
  OR (length(public_body)-length(replace(public_body,internal_clause,'')))<>length(internal_clause)
  OR replace(public_body,internal_clause,portal_clause) IS DISTINCT FROM scoped_body THEN
  RAISE EXCEPTION 'Portal runtime requires independent review' USING ERRCODE='55000';
 END IF;
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(target) WHERE original_oid=target;
 IF NOT portal_scope.runtime_valid() THEN RAISE EXCEPTION 'Portal runtime remains out of sync' USING ERRCODE='55000';END IF;
END $sync$;

NOTIFY pgrst, 'reload schema';
COMMIT;
