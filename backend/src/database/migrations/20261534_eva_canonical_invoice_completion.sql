BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $change$
DECLARE
 draft oid:='public.calculation_autofill_action(text,text,text,boolean,text,text,text,uuid,jsonb)'::regprocedure;
 completion oid:='public.eva_intake_published_completions(text,uuid[])'::regprocedure;
 original text;
 changed text;
 old_guard text:=$old$IF (SELECT count(*) FROM public.documents WHERE organization_id=p_org AND customer_id=u.customer_id AND consumer_unit_id=u.id AND document_type='INVOICE_DISTRIBUTOR' AND to_char(reference_month,'YYYY-MM')=p_month)<>1 THEN$old$;
 new_guard text:=$new$IF NOT (SELECT count(*)=1 AND coalesce(bool_and(current_invoice.id=d.id AND current_invoice.file_verified AND current_invoice.file_hash=d.file_hash),false) FROM public.eva_operational_invoices current_invoice WHERE current_invoice.organization_id=p_org AND current_invoice.customer_id=u.customer_id AND current_invoice.consumer_unit_id=u.id AND current_invoice.document_type='INVOICE_DISTRIBUTOR' AND to_char(current_invoice.reference_month,'YYYY-MM')=p_month) THEN$new$;
 old_match text:=$old$AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.report->'units')x WHERE x->>'id'=i.unit_id AND x->>'documentId'=i.document_id::text AND x->>'sourceHash'=i.file_hash)$old$;
 new_match text:=$new$AND EXISTS(
  SELECT 1 FROM jsonb_array_elements(v.report->'units') x
  WHERE x->>'id'=i.unit_id AND (
   (x->>'documentId'=i.document_id::text AND x->>'sourceHash'=i.file_hash)
   OR (i.external IS FALSE AND EXISTS(
    WITH RECURSIVE versions(id,file_hash) AS (
     SELECT d.id,d.file_hash
     UNION
     SELECT next_doc.id,next_doc.file_hash FROM public.documents next_doc
     JOIN versions prev ON prev.id=next_doc.catalog_previous_id
     WHERE next_doc.organization_id=i.organization_id AND next_doc.customer_id=i.customer_id
       AND next_doc.consumer_unit_id=i.unit_id AND next_doc.reference_month=d.reference_month
       AND next_doc.document_type='INVOICE_DISTRIBUTOR' AND next_doc.file_verified
    )
    SELECT 1 FROM versions WHERE id<>d.id AND id=x->>'documentId' AND file_hash=x->>'sourceHash'
   ))
  )
 )$new$;
BEGIN
 original:=pg_get_functiondef(draft);
 IF position(old_guard IN original)>0 THEN
  EXECUTE replace(original,old_guard,new_guard);
 ELSIF position(new_guard IN original)=0 THEN
  RAISE EXCEPTION 'Review EVA canonical invoice guard';
 END IF;
 IF NOT portal_scope.runtime_valid() THEN RAISE EXCEPTION 'Review portal runtime before updating internal intake completion'; END IF;
 original:=pg_get_functiondef(completion);
 IF position(old_match IN original)>0 THEN
  changed:=replace(original,old_match,new_match);
  EXECUTE changed;
 ELSIF position(new_match IN original)=0 THEN
  RAISE EXCEPTION 'Review EVA publication proof';
 END IF;
 -- This additional proof is restricted to internal intakes. Preserve the audited
 -- portal implementation, including its independent unit and identity scope.
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(completion)
 WHERE original_oid=completion AND original_name='eva_intake_published_completions' AND root;
 IF NOT FOUND OR NOT portal_scope.runtime_valid() THEN RAISE EXCEPTION 'Portal completion runtime remains out of sync'; END IF;
END $change$;
NOTIFY pgrst,'reload schema';
COMMIT;
