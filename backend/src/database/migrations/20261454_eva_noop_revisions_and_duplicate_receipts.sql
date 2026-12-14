BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Compare all report fields except the CCEE lookup context and the
-- wording of the existing fee allocation field. Its value and state remain.
CREATE OR REPLACE FUNCTION public.eva_review_effective_report(report jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN jsonb_typeof(report->'units')='array' THEN jsonb_set(report,'{units}',coalesce((
  SELECT jsonb_agg(
   CASE WHEN jsonb_typeof(u->'fields')='array' THEN
    jsonb_set(u #- '{sources,cceeLocal}','{fields}',coalesce((
      SELECT jsonb_agg(CASE WHEN f->>'key'='fee:allocation' THEN f-ARRAY['source','observation'] ELSE f END ORDER BY field_order)
      FROM jsonb_array_elements(u->'fields') WITH ORDINALITY fields(f,field_order)
    ),'[]'::jsonb))
   ELSE u #- '{sources,cceeLocal}' END ORDER BY unit_order)
  FROM jsonb_array_elements(report->'units') WITH ORDINALITY units(u,unit_order)
 ),'[]'::jsonb)) ELSE report END
$$;
REVOKE ALL ON FUNCTION public.eva_review_effective_report(jsonb) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE d text; anchor text:='FROM classified[[:space:]]+WHERE';
BEGIN
 d:=pg_get_functiondef('public.eva_document_review_display_rows(text)'::regprocedure);
 IF strpos(d,'eva_review_effective_report')=0 THEN
  IF d !~ anchor THEN RAISE EXCEPTION 'Review display baseline changed'; END IF;
  EXECUTE regexp_replace(d,anchor,$new$FROM classified
 WHERE (stage NOT IN ('APPROVAL','REVISION') OR NOT EXISTS (
   SELECT 1 FROM public.eva_closing_publications p
   JOIN public.eva_assisted_closing_versions v ON v.organization_id=p.organization_id
    AND v.customer_id=p.customer_id AND v.id=p.closing_id AND v.payload_hash=p.source_hash
   WHERE p.organization_id=p_org AND p.customer_id=x->>'customerId' AND v.month=x->>'month'
    AND v.version<(x->>'version')::int AND v.report->'unitIds'=x->'unitIds'
    AND coalesce(v.report#>>'{scope,kind}','CUSTOMER')=x->>'scopeKind'
    AND (SELECT e.state FROM public.eva_assisted_closing_events e
         WHERE e.organization_id=p_org AND e.closing_id=v.id ORDER BY e.sequence DESC LIMIT 1)='APPROVED'
    AND (SELECT e.state FROM public.eva_closing_publication_events e
         WHERE e.organization_id=p_org AND e.publication_id=p.id ORDER BY e.sequence DESC LIMIT 1)='PUBLISHED'
    AND NOT EXISTS (SELECT 1 FROM public.eva_assisted_closing_versions n
      WHERE n.organization_id=p_org AND n.customer_id=v.customer_id AND n.month=v.month AND n.version>v.version
       AND n.report->'unitIds' ?| ARRAY(SELECT jsonb_array_elements_text(x->'unitIds'))
       AND (SELECT e.state FROM public.eva_assisted_closing_events e
        WHERE e.organization_id=p_org AND e.closing_id=n.id ORDER BY e.sequence DESC LIMIT 1)='APPROVED')
    AND public.eva_review_effective_report(v.report)=public.eva_review_effective_report(classified.report)
 )) AND$new$);
 END IF;
END
$patch$;

-- A policy edit may prepare unpublished months, but an intervening draft
-- does not invalidate the last approved version's original invoice.
DO $patch$
DECLARE d text; old text:=$old$AND cv.version=(SELECT max(n.version) FROM public.eva_assisted_closing_versions n WHERE n.organization_id=p_org AND n.customer_id=u.customer_id AND n.month=cv.month AND n.report->'unitIds'?u.id)$old$;
BEGIN
 d:=pg_get_functiondef('public.eva_flow_action(text,text,text,text,text,jsonb)'::regprocedure);
 IF strpos(d,'WHERE e.organization_id=p_org AND e.closing_id=n.id ORDER BY e.sequence DESC LIMIT 1')=0 THEN
  IF strpos(d,old)=0 THEN RAISE EXCEPTION 'Operational wake baseline changed'; END IF;
  EXECUTE replace(d,old,$new$AND cv.version=(SELECT max(n.version) FROM public.eva_assisted_closing_versions n WHERE n.organization_id=p_org AND n.customer_id=u.customer_id AND n.month=cv.month AND n.report->'unitIds'?u.id AND (SELECT e.state FROM public.eva_assisted_closing_events e WHERE e.organization_id=p_org AND e.closing_id=n.id ORDER BY e.sequence DESC LIMIT 1)='APPROVED')$new$);
 END IF;
END
$patch$;

-- A stopped duplicate with the OCR response already received may be closed
-- through the existing audited dismiss action, retaining its provider receipt.
CREATE OR REPLACE FUNCTION public.eva_intake_can_dismiss_duplicate(i public.eva_automatic_intakes) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT i.raw_result IS NOT NULL AND i.proof->>'state'='MATCH'
 AND i.document_type='INVOICE_DISTRIBUTOR'
 AND EXISTS (SELECT 1 FROM public.eva_automatic_intake_events e
  WHERE e.organization_id=i.organization_id AND e.intake_id=i.id
   AND (e.body#>>'{diagnostic,code}'='EXISTING_DOCUMENT'
    OR e.body->>'note'='Já existe uma fatura desta unidade e competência. Confira a versão existente, sem iniciar outra leitura.'))
 AND EXISTS (SELECT 1 FROM public.documents d
  WHERE d.organization_id=i.organization_id AND d.customer_id=i.customer_id
   AND d.consumer_unit_id=i.unit_id AND to_char(d.reference_month,'YYYY-MM')=i.month
   AND d.document_type=i.document_type AND d.file_verified AND d.file_hash<>i.file_hash)
$$;
REVOKE ALL ON FUNCTION public.eva_intake_can_dismiss_duplicate(public.eva_automatic_intakes) FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE d text; old text:='AND operation_url IS NULL)'; old2 text:='OR i.operation_url IS NOT NULL THEN';
BEGIN
 d:=pg_get_functiondef('public.eva_intake_administration(text,text,text,boolean,text,uuid,jsonb)'::regprocedure);
 IF strpos(d,'eva_intake_can_dismiss_duplicate')=0 THEN
  IF strpos(d,old)=0 OR strpos(d,old2)=0 THEN RAISE EXCEPTION 'Intake dismissal baseline changed'; END IF;
  d:=replace(d,old,'AND (operation_url IS NULL OR public.eva_intake_can_dismiss_duplicate(eva_automatic_intakes)))');
  EXECUTE replace(d,old2,'OR (i.operation_url IS NOT NULL AND NOT coalesce(public.eva_intake_can_dismiss_duplicate(i),false)) THEN');
 END IF;
END
$patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
