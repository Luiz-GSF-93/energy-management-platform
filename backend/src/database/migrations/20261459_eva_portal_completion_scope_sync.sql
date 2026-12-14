BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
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
COMMIT;
