-- Explicit supplier allocation confirmation, restricted to the same original,
-- active registration and currently authorized internal reviewer. No totals change.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION public.eva_confirmed_supplier_binding(p_id uuid,p_diagnostic jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE i public.eva_automatic_intakes;e public.eva_automatic_intake_events;role_name text;r jsonb;
BEGIN
 SELECT * INTO i FROM public.eva_automatic_intakes WHERE id=p_id;
 IF i.id IS NULL OR jsonb_typeof(p_diagnostic->'fields') IS DISTINCT FROM 'array' OR jsonb_array_length(p_diagnostic->'fields')<>4
 OR p_diagnostic#>>'{fields,0,key}' IS DISTINCT FROM 'taxId' OR p_diagnostic#>>'{fields,1,key}' IS DISTINCT FROM 'address'
 OR p_diagnostic#>>'{fields,2,key}' IS DISTINCT FROM 'unit' OR p_diagnostic#>>'{fields,3,key}' IS DISTINCT FROM 'period'
 OR p_diagnostic->>'fileHash' IS DISTINCT FROM i.file_hash
 OR p_diagnostic->>'documentType' IS DISTINCT FROM 'INVOICE_SUPPLIER'
 OR p_diagnostic#>>'{fields,0,status}' IS DISTINCT FROM 'MATCH'
 OR jsonb_array_length(p_diagnostic#>'{fields,0,found}')<>1
 OR regexp_replace(upper(p_diagnostic#>>'{fields,0,found,0}'),'[^A-Z0-9]','','g') IS DISTINCT FROM regexp_replace(upper(p_diagnostic#>>'{registration,taxId}'),'[^A-Z0-9]','','g')
 OR p_diagnostic#>>'{fields,3,status}' IS DISTINCT FROM 'INCONCLUSIVE'
 OR p_diagnostic#>'{fields,3,found}' IS DISTINCT FROM '[]'::jsonb
 OR coalesce(p_diagnostic#>>'{fields,2,status}','') NOT IN('MATCH','INCONCLUSIVE')
 OR p_diagnostic#>>'{fields,2,status}'='INCONCLUSIVE' AND p_diagnostic#>'{fields,2,found}' IS DISTINCT FROM '[]'::jsonb
 OR coalesce(p_diagnostic#>>'{fields,1,status}','') NOT IN('MATCH','MISMATCH')
 OR jsonb_array_length(p_diagnostic#>'{fields,1,found}')<>1
 OR coalesce(length(p_diagnostic#>>'{fields,1,found,0}'),0)<12
 OR NOT public.eva_identity_registration_current(i.organization_id,p_diagnostic->'registration') THEN RETURN NULL;END IF;
 SELECT * INTO e FROM public.eva_automatic_intake_events WHERE organization_id=i.organization_id AND intake_id=i.id AND event='CONTINUATION_REQUESTED' ORDER BY sequence DESC LIMIT 1;
 IF e.id IS NULL OR e.body->>'fileHash' IS DISTINCT FROM i.file_hash
 OR e.body->'registration' IS DISTINCT FROM p_diagnostic->'registration'
 OR coalesce(length(btrim(e.body->>'reason')),0)<20
 OR EXISTS(SELECT 1 FROM public.eva_automatic_intake_events x WHERE x.intake_id=i.id AND x.organization_id=i.organization_id AND x.sequence>e.sequence AND x.event IN('SOURCE_REVIEW','DISMISSED','RESTORED')) THEN RETURN NULL;END IF;
 SELECT name INTO role_name FROM public.roles WHERE organization_id=i.organization_id AND id::text=e.body->>'roleId';
 IF role_name IS DISTINCT FROM 'admin_org' THEN RETURN NULL;END IF;
 BEGIN
  PERFORM public.eva_intake_identity_action(i.organization_id,e.actor_id,e.body->>'roleId',coalesce((e.body->>'platform')::boolean,false),'list',NULL,jsonb_build_object('ids',jsonb_build_array(i.id)));
 EXCEPTION WHEN insufficient_privilege THEN RETURN NULL;END;
 RETURN jsonb_build_object('accepted',true,'reviewId',e.id,'address',p_diagnostic#>>'{fields,1,found,0}',
  'periodAttestation',jsonb_build_object('month',p_diagnostic#>>'{registration,month}','fileHash',i.file_hash,'reviewId',e.id),
  'registration',p_diagnostic->'registration','reason',e.body->>'reason','financialApproval',false);
END$$;
REVOKE ALL ON FUNCTION public.eva_confirmed_supplier_binding(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.eva_intake_identity_resume_proof(p_id uuid,p_token uuid,p_diagnostic jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;i public.eva_automatic_intakes;old public.eva_intake_identity_reviews;binding jsonb;
BEGIN
 r:=public.eva_intake_identity_work(p_id,p_token,p_diagnostic);
 IF coalesce((r->>'accepted')::boolean,false) OR coalesce((r->>'rejected')::boolean,false) THEN RETURN r;END IF;
 SELECT * INTO STRICT i FROM public.eva_automatic_intakes WHERE id=p_id;
 binding:=public.eva_confirmed_supplier_binding(p_id,p_diagnostic);
 IF binding IS NOT NULL THEN RETURN binding;END IF;
 IF p_diagnostic#>>'{fields,0,status}' IS DISTINCT FROM 'MATCH' OR p_diagnostic#>>'{fields,1,status}' IS DISTINCT FROM 'MATCH' OR p_diagnostic#>>'{fields,2,status}' IS DISTINCT FROM 'MATCH' OR p_diagnostic#>>'{fields,3,status}' IS DISTINCT FROM 'MATCH' THEN RETURN r;END IF;
 SELECT * INTO old FROM public.eva_intake_identity_reviews WHERE organization_id=i.organization_id AND intake_id=i.id AND kind='CONTINUE' AND source_hash=i.file_hash
  AND diagnostic->'registration'=p_diagnostic->'registration' AND public.eva_identity_registration_current(i.organization_id,diagnostic->'registration')
  AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_diagnostic#>'{fields,2,found}') code(value) WHERE regexp_replace(code.value,'[^0-9]','','g')=diagnostic->>'unitCode') ORDER BY created_at DESC LIMIT 1;
 IF old.id IS NOT NULL THEN RETURN jsonb_build_object('accepted',true,'reviewId',old.id,'unitCode',old.diagnostic->>'unitCode');END IF;
 RETURN r;
END$$;
CREATE OR REPLACE FUNCTION public.eva_supplier_identity_lineage(p_org text, p_customer text, p_unit text, p_document text, p_hash text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT public.ocr_identity_unit_lineage(p_org,p_customer,p_unit,u.consumer_unit_number)||jsonb_build_object('auditedAddresses',coalesce((
  SELECT jsonb_agg(DISTINCT r.diagnostic#>>'{fields,1,found,0}') FROM public.eva_intake_identity_reviews r JOIN public.eva_automatic_intakes i ON i.id=r.intake_id AND i.organization_id=r.organization_id
  WHERE r.organization_id=p_org AND r.customer_id=p_customer AND r.unit_id=p_unit AND r.source_hash=p_hash AND r.kind='ADDRESS'
   AND i.document_id=p_document AND i.file_hash=p_hash AND i.proof->>'state'='MATCH'
   -- The source-bound address decision survives only a proven UC edit chain.
   -- Every other registered identity field must still match the current unit.
   AND regexp_replace(r.diagnostic#>>'{registration,unitNumber}','[^A-Z0-9]','','gi') IN
    (SELECT jsonb_array_elements_text(public.ocr_identity_unit_lineage(p_org,p_customer,p_unit,u.consumer_unit_number)->'codes'))
   AND public.eva_identity_registration_current(p_org,jsonb_set(r.diagnostic->'registration','{unitNumber}',to_jsonb(u.consumer_unit_number)))
 ),'[]'::jsonb))||coalesce((SELECT jsonb_build_object('periodAttestation',b.value->'periodAttestation','auditedAddresses',jsonb_build_array(b.value->>'address')) FROM public.eva_automatic_intakes i CROSS JOIN LATERAL (SELECT public.eva_confirmed_supplier_binding(i.id,i.proof->'identityAttestation') AS value) b WHERE i.organization_id=p_org AND i.document_id=p_document AND i.file_hash=p_hash AND i.unit_id=p_unit AND i.customer_id=p_customer AND i.proof->>'state'='MATCH' AND b.value IS NOT NULL LIMIT 1),'{}'::jsonb)
 FROM public.documents d JOIN public.consumer_units u ON u.organization_id=d.organization_id AND u.customer_id=d.customer_id AND u.id=d.consumer_unit_id
 WHERE d.organization_id=p_org AND d.customer_id=p_customer AND d.consumer_unit_id=p_unit AND d.id=p_document AND d.file_hash=p_hash AND d.file_verified AND d.document_type='INVOICE_SUPPLIER' AND u.status='ACTIVE'
$function$;

NOTIFY pgrst,'reload schema';
COMMIT;
