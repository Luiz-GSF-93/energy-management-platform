BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- A verified upload can still fail invoice identity preflight. Such a revision
-- remains in the document catalog without replacing a reviewed OCR source.
CREATE OR REPLACE FUNCTION public.eva_invoice_revision_identity_rejected(p_org text,p_document text,p_hash text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.document_ocr_jobs j
  WHERE j.organization_id=p_org AND j.document_id=p_document AND j.file_hash=p_hash
   AND j.state='FAILED' AND j.error_code='IDENTITY_MISMATCH'
   AND j.identity_preflight->>'state'='MISMATCH'
   AND j.submission_started_at IS NULL AND j.operation_url IS NULL
 )
$$;
REVOKE ALL ON FUNCTION public.eva_invoice_revision_identity_rejected(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.eva_invoice_revision_identity_rejected(text,text,text) TO service_role;

CREATE OR REPLACE VIEW public.eva_operational_invoices AS
SELECT d.*
FROM public.documents d
WHERE NOT EXISTS (
 SELECT 1 FROM public.document_catalog c
 WHERE c.document_id=d.id AND c.organization_id=d.organization_id AND c.tag='MODEL'
)
AND (d.document_type<>'INVOICE_DISTRIBUTOR' OR NOT public.eva_invoice_revision_identity_rejected(d.organization_id,d.id,d.file_hash))
AND NOT EXISTS (
 SELECT 1 FROM public.documents newer
 WHERE newer.organization_id=d.organization_id AND newer.customer_id=d.customer_id
  AND newer.consumer_unit_id=d.consumer_unit_id AND newer.reference_month=d.reference_month
  AND newer.document_type=d.document_type AND newer.catalog_previous_id=d.id AND newer.file_verified
  AND (
   d.document_type<>'INVOICE_DISTRIBUTOR'
   OR NOT public.eva_invoice_revision_identity_rejected(newer.organization_id,newer.id,newer.file_hash)
   -- Fall back only to a verified document with a durable extraction of its
   -- own hash. Rejected or unread predecessors must not enter a calculation.
   OR NOT (d.file_verified AND EXISTS (
    SELECT 1 FROM public.document_ocr_jobs j
    JOIN public.document_ocr_results r ON r.organization_id=j.organization_id AND r.document_id=j.document_id
     AND r.job_id=j.id AND r.file_hash=j.file_hash
    WHERE j.organization_id=d.organization_id AND j.document_id=d.id AND j.file_hash=d.file_hash
     AND j.state='SUCCEEDED'
   ))
   -- A later valid replacement in the same series still takes precedence
   -- even when its immediate predecessor was rejected.
   OR EXISTS (
    SELECT 1 FROM public.document_catalog old
    JOIN public.document_catalog later ON later.organization_id=old.organization_id
     AND later.series_id=old.series_id AND later.version>old.version
    JOIN public.documents accepted ON accepted.organization_id=later.organization_id AND accepted.id=later.document_id
    WHERE old.organization_id=d.organization_id AND old.document_id=d.id
     AND accepted.customer_id=d.customer_id AND accepted.consumer_unit_id=d.consumer_unit_id
     AND accepted.reference_month=d.reference_month AND accepted.document_type=d.document_type AND accepted.file_verified
     AND NOT public.eva_invoice_revision_identity_rejected(accepted.organization_id,accepted.id,accepted.file_hash)
   )
  )
 );

NOTIFY pgrst,'reload schema';
COMMIT;
