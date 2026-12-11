BEGIN;
SET LOCAL lock_timeout='5s';

-- Preserve the installed operational flow, including production-only revisions.
-- Add allocationMethod to the existing financial-rule validator and fail on drift.
DO $patch$
DECLARE
 definition text := pg_get_functiondef('public.eva_flow_action(text,text,text,text,text,jsonb)'::regprocedure);
 old_clause text := $clause$rule-ARRAY['bindingId','rubrics','sourceReference']<>'{}'::jsonb OR jsonb_typeof(rule->'rubrics')$clause$;
 new_clause text := $clause$rule-ARRAY['bindingId','rubrics','sourceReference','allocationMethod']<>'{}'::jsonb OR (rule ? 'allocationMethod' AND coalesce(rule->>'allocationMethod','') NOT IN ('UNIT','EQUAL_SPLIT')) OR jsonb_typeof(rule->'rubrics')$clause$;
BEGIN
 IF strpos(definition,new_clause)>0 THEN RETURN; END IF;
 IF (length(definition)-length(replace(definition,old_clause,'')))/length(old_clause)<>1 THEN
  RAISE EXCEPTION 'EVA financial allocation validator changed';
 END IF;
 EXECUTE replace(definition,old_clause,new_clause);
END
$patch$;

CREATE OR REPLACE FUNCTION public.ccee_eva_prepare_equal_split(
 p_org text,p_actor text,p_job uuid,p_month text,p_source_hash text,p_rubric text,
 p_amount text,p_effect text,p_label text,p_mapping text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET statement_timeout='30s' AS $$
DECLARE
 job public.ccee_integration_jobs;
 binding public.ccee_unit_authorizations;
 other_binding public.ccee_unit_authorizations;
 unit_row public.consumer_units;
 prior public.calculation_monthly_costs;
 policy public.eva_operational_policies;
 member_count integer;
 allocation_reference text;
 provider_data jsonb;
 units text[];
 basis_month date;
 cents bigint;
 index_of_unit integer;
 unit_amount text;
 identifiers text;
 item_id uuid;
 item jsonb;
 items jsonb;
 provenance text;
 receipt jsonb;
 allocation_details jsonb;
BEGIN
 PERFORM public.assert_ccee_data_actor(p_org,p_actor,'manage');
 -- Checks contracts entitlement via the existing EVA scoped closing policy.
 PERFORM public.eva_flow_actor(p_org,p_actor,true);
 IF NOT EXISTS (
   SELECT 1 FROM public.organization_members m JOIN public.roles r ON r.id=m.role_id AND r.organization_id=m.organization_id
   WHERE m.organization_id=p_org AND m.user_id::text=p_actor AND upper(m.status)='ACTIVE'
    AND r.permissions ? 'fd8a932f-87c0-4f86-8389-9f30c50e95b7'
    AND (m.permission_limit IS NULL OR m.permission_limit ? 'fd8a932f-87c0-4f86-8389-9f30c50e95b7')
 ) THEN RAISE EXCEPTION 'Financial draft permission required' USING ERRCODE='42501'; END IF;
 IF coalesce(p_month,'') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
   OR coalesce(p_amount,'') !~ '^(0|[1-9][0-9]{0,11})[.][0-9]{2}$'
   OR coalesce(p_source_hash,'') !~ '^[a-f0-9]{64}$'
   OR coalesce(p_effect,'') NOT IN ('COST','CREDIT')
   OR coalesce(length(btrim(p_label)),0) NOT BETWEEN 1 AND 120
 THEN RAISE EXCEPTION 'Invalid CCEE amount or period' USING ERRCODE='22023'; END IF;
 basis_month:=(p_month||'-01')::date;
 SELECT * INTO job FROM public.ccee_integration_jobs
  WHERE id=p_job AND organization_id=p_org AND month=basis_month AND kind='DRI_RESULTS'
   AND state='SUCCEEDED' AND result->'complete'='true'::jsonb;
 IF NOT FOUND THEN RAISE EXCEPTION 'Complete DRI result required' USING ERRCODE='22023'; END IF;
 SELECT * INTO binding FROM public.ccee_unit_authorizations
  WHERE id=job.authorization_id AND organization_id=p_org;
 PERFORM public.assert_ccee_data_binding(p_org,binding.id,basis_month,'DRI_RESULTS');
 provider_data:=job.result->'data';
 IF provider_data->>'sourceHash' IS DISTINCT FROM p_source_hash
   OR provider_data->>'participantTaxId' IS DISTINCT FROM binding.dri_tax_id
   OR provider_data->>'participantCode' IS DISTINCT FROM binding.dri_agent_code
   OR provider_data->>'scope' IS DISTINCT FROM 'PARTICIPANT'
   OR provider_data->>'month' IS DISTINCT FROM p_month
   OR jsonb_typeof(provider_data->'rows') IS DISTINCT FROM 'array'
   OR jsonb_array_length(provider_data->'rows')<>1
   OR (coalesce(p_rubric,''),coalesce(p_mapping,''),coalesce(provider_data->>'reportId',''),coalesce(provider_data->>'frameId','')) NOT IN (
    ('MCP','CCEE_LFN001_Q2_MCP_1','56','264'),('MCP','CCEE_SUM001_Q4_MCP_1','114','451'),
    ('ASSOCIATIVE','CCEE_VCA001_Q2_CONTRIBUTION_1','119','470'),
    ('PENALTY','CCEE_LFPEN001_Q2_PENALTY_1','86','361'),('EER','CCEE_LFRES001_Q2_EER_1','70','318')
   )
 THEN RAISE EXCEPTION 'DRI result identity or rubric changed' USING ERRCODE='40001'; END IF;
 -- Serialize all revisions of the same consolidated obligation across source jobs.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org||':'||binding.customer_id||':'||p_month,4137));
 SELECT * INTO policy FROM public.eva_operational_policies
  WHERE organization_id=p_org AND enabled AND prepare_sources FOR SHARE;
 SELECT min(r->>'sourceReference'),count(*) INTO allocation_reference,member_count
  FROM jsonb_array_elements(coalesce(policy.financial_rules,'[]'::jsonb)) r
  WHERE r->>'bindingId'=binding.id::text AND r->'rubrics' ? p_rubric AND r->>'allocationMethod'='EQUAL_SPLIT';
 IF member_count<>1 THEN RAISE EXCEPTION 'Approved equal allocation rule required' USING ERRCODE='42501'; END IF;
 -- Lock the same customer row used by newly inserted units through their foreign key.
 PERFORM 1 FROM public.customers WHERE organization_id=p_org AND id=binding.customer_id FOR UPDATE;
 PERFORM u.id FROM public.consumer_units u WHERE u.organization_id=p_org AND u.customer_id=binding.customer_id ORDER BY u.id FOR SHARE;
 SELECT array_agg(id ORDER BY id) INTO units FROM public.consumer_units
  WHERE organization_id=p_org AND customer_id=binding.customer_id AND status='ACTIVE';
 member_count:=coalesce(cardinality(units),0);
 IF member_count NOT BETWEEN 2 AND 100 OR NOT(binding.consumer_unit_id=ANY(units))
 THEN RAISE EXCEPTION 'Confirmed shared unit set required' USING ERRCODE='42501'; END IF;
 FOREACH identifiers IN ARRAY units LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org||identifiers,192));
  SELECT * INTO other_binding FROM public.ccee_unit_authorizations
   WHERE organization_id=p_org AND customer_id=binding.customer_id AND consumer_unit_id=identifiers ORDER BY revision DESC LIMIT 1;
  IF other_binding.id IS NULL OR other_binding.dri_agent_code IS DISTINCT FROM binding.dri_agent_code
     OR other_binding.dri_tax_id IS DISTINCT FROM binding.dri_tax_id
  THEN RAISE EXCEPTION 'All recipient units must belong to the same reviewed agent' USING ERRCODE='42501'; END IF;
  PERFORM public.assert_ccee_data_binding(p_org,other_binding.id,basis_month,'DRI_RESULTS');
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org||':'||identifiers||':'||p_month,136));
 END LOOP;
 allocation_details:=jsonb_build_object('customerId',binding.customer_id,'month',p_month,'rubric',p_rubric,'units',units,'sourceHash',p_source_hash,'total',p_amount,'effect',p_effect);
 SELECT e.details INTO receipt FROM public.ccee_integration_events e WHERE e.organization_id=p_org
   AND e.event='EVA_CCEE_EQUAL_ALLOCATION' AND e.details->>'customerId'=binding.customer_id
   AND e.details->>'month'=p_month AND e.details->>'rubric'=p_rubric LIMIT 1;
 IF FOUND AND receipt IS DISTINCT FROM allocation_details
 THEN RAISE EXCEPTION 'Prior consolidated allocation differs' USING ERRCODE='40001'; END IF;
 cents:=(p_amount::numeric*100)::bigint;
 provenance:='CCEE DRI · '||coalesce(provider_data->>'eventCode','')||' · '||p_mapping||' · SHA-256 '||p_source_hash
  ||' · Política auditada de alocação automática: rateio igual entre '||member_count||' unidades ativas. '||left(allocation_reference,500);
 FOR index_of_unit IN 1..member_count LOOP
  SELECT * INTO unit_row FROM public.consumer_units WHERE id=units[index_of_unit] AND organization_id=p_org;
  SELECT * INTO prior FROM public.calculation_monthly_costs WHERE organization_id=p_org AND consumer_unit_id=unit_row.id
    AND month=p_month ORDER BY version DESC LIMIT 1 FOR UPDATE;
  items:=coalesce(prior.costs->'items','[]'::jsonb);
  identifiers:=md5(jsonb_build_array(p_org,binding.customer_id,unit_row.id,p_month,'CCEE_EQUAL_SPLIT',p_rubric)::text);
  item_id:=(substr(identifiers,1,8)||'-'||substr(identifiers,9,4)||'-5'||substr(identifiers,14,3)||'-a'||substr(identifiers,18,3)||'-'||substr(identifiers,21,12))::uuid;
  unit_amount:=((cents/member_count+CASE WHEN index_of_unit<=cents%member_count THEN 1 ELSE 0 END)::numeric/100)::numeric(14,2)::text;
  item:=jsonb_build_object('id',item_id,'label',p_label||' · rateio igual','category','CCEE','scenario','ACL','effect',p_effect,'amount',unit_amount,'source',provenance,'taxTreatment','INCLUDED');
  IF receipt IS NOT NULL THEN
   IF NOT(items @> jsonb_build_array(item)) THEN RAISE EXCEPTION 'Previously allocated draft changed' USING ERRCODE='40001'; END IF;
   CONTINUE;
  END IF;
  IF prior.costs->'noCosts'='true'::jsonb OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(items) k WHERE k->>'category'='CCEE'
     AND (k->>'source' NOT LIKE 'CCEE DRI ·%' OR k->>'source' IS NULL OR k->>'source' LIKE '%'||p_mapping||'%'
          OR p_rubric='MCP' AND k->>'label' ~* 'MCP|MERCADO DE CURTO PRAZO')
  ) THEN RAISE EXCEPTION 'Existing CCEE cost requires reconciliation' USING ERRCODE='40001'; END IF;
  IF prior.status='DRAFT' THEN
   UPDATE public.calculation_monthly_costs SET
    costs=jsonb_build_object('noCosts',false,'items',items||jsonb_build_array(item)),updated_by=p_actor
   WHERE id=prior.id AND organization_id=p_org;
  ELSE
   INSERT INTO public.calculation_monthly_costs(organization_id,customer_id,consumer_unit_id,month,previous_id,costs,source_reference,notes,correction_reason,unit_context,created_by,updated_by)
   VALUES(p_org,binding.customer_id,unit_row.id,p_month,prior.id,jsonb_build_object('noCosts',false,'items',items||jsonb_build_array(item)),provenance,
    'Custo CCEE em rascunho para conferência de cobertura e competência.',provenance,
    jsonb_build_object('distributor',unit_row.distributor,'tariff_group',unit_row.tariff_group,'tariff_subgroup',unit_row.tariff_subgroup,'tariff_modality',unit_row.tariff_modality,'state',unit_row.state,'free_market',unit_row.free_market),p_actor,p_actor);
  END IF;
 END LOOP;
 IF receipt IS NULL THEN
  INSERT INTO public.ccee_integration_events(organization_id,actor_id,job_id,event,details)
   VALUES(p_org,p_actor,p_job,'EVA_CCEE_EQUAL_ALLOCATION',allocation_details);
 END IF;
 RETURN jsonb_build_object('allocated',true,'reused',receipt IS NOT NULL,'unitCount',member_count);
END$$;
REVOKE ALL ON FUNCTION public.ccee_eva_prepare_equal_split(text,text,uuid,text,text,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ccee_eva_prepare_equal_split(text,text,uuid,text,text,text,text,text,text,text) TO service_role;

NOTIFY pgrst,'reload schema';
COMMIT;
