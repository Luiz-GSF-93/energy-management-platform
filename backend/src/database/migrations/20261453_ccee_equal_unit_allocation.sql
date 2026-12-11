BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.eva_flow_action(p_org text,p_actor text,p_action text,p_unit text DEFAULT NULL,p_month text DEFAULT NULL,p_body jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET statement_timeout='30s' AS $$
DECLARE rights jsonb;p public.eva_operational_policies;r public.eva_operational_reviews;v public.eva_assisted_closing_versions;c public.calculation_monthly_costs;u public.consumer_units;rule jsonb;existing public.ccee_integration_events;req uuid;reply jsonb;role_name text;
BEGIN
 rights:=public.eva_flow_actor(p_org,p_actor,p_action NOT IN('read','status','notifications'));
 IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text)>40000 OR p_action NOT IN('read','configure','status','submit','return','ack_costs') THEN RAISE EXCEPTION 'Invalid operational command' USING ERRCODE='22023';END IF;
 SELECT * INTO p FROM public.eva_operational_policies WHERE organization_id=p_org;
 IF p_action='read' THEN PERFORM public.assert_ccee_data_actor(p_org,p_actor,'view');RETURN jsonb_build_object('organizationId',p_org,'policy',to_jsonb(p),'canManage',rights->'canManage','canConfigure',rights->>'role'='admin_org','runsTotal',(SELECT count(*) FROM public.eva_operational_runs rr WHERE rr.organization_id=p_org),'runs',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM(SELECT rr.*,cu.name unit_name,cc.company_name customer_name FROM public.eva_operational_runs rr JOIN public.consumer_units cu ON cu.id=rr.consumer_unit_id AND cu.organization_id=rr.organization_id JOIN public.customers cc ON cc.id=rr.customer_id AND cc.organization_id=rr.organization_id WHERE rr.organization_id=p_org ORDER BY rr.updated_at DESC LIMIT 100)x),'rows',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM(SELECT q.*,cust.company_name customer_name,unitrow.name unit_name FROM public.eva_operational_reviews q JOIN public.customers cust ON cust.id=q.customer_id AND cust.organization_id=q.organization_id JOIN public.consumer_units unitrow ON unitrow.id=q.consumer_unit_id AND unitrow.organization_id=q.organization_id WHERE q.organization_id=p_org ORDER BY q.updated_at DESC LIMIT 100)x));END IF;
 IF p_action='configure' THEN
  PERFORM public.ccee_permanent_automation_actor(p_org,p_actor);
  IF rights->>'role' IS DISTINCT FROM 'admin_org' OR rights->'canManage' IS DISTINCT FROM 'true'::jsonb OR p_org<>'org_default' OR p_body-ARRAY['enabled','reason','requestId','calendarRules','financialRules','discoverBindings','prepareSources','revision']<>'{}'::jsonb OR jsonb_typeof(p_body->'enabled') IS DISTINCT FROM 'boolean' OR length(coalesce(p_body->>'reason','')) NOT BETWEEN 20 AND 1000 THEN RAISE EXCEPTION 'Administrator policy required' USING ERRCODE='42501';END IF;
  req:=(p_body->>'requestId')::uuid;IF req IS NULL THEN RAISE EXCEPTION 'Request required';END IF;
  SELECT * INTO existing FROM public.ccee_integration_events WHERE organization_id=p_org AND request_id=req;
  IF FOUND THEN IF existing.actor_id<>p_actor OR existing.details->'command' IS DISTINCT FROM to_jsonb(md5(p_body::text)) THEN RAISE EXCEPTION 'Policy request changed' USING ERRCODE='40001';END IF;RETURN existing.details->'result';END IF;
  IF p.organization_id IS NOT NULL AND (p_body->>'revision')::integer IS DISTINCT FROM p.revision THEN RAISE EXCEPTION 'Policy changed' USING ERRCODE='40001';END IF;
  IF jsonb_typeof(coalesce(p_body->'calendarRules','[]'))<>'array' OR jsonb_array_length(coalesce(p_body->'calendarRules','[]'))>100 OR jsonb_typeof(coalesce(p_body->'financialRules','[]'))<>'array' OR jsonb_array_length(coalesce(p_body->'financialRules','[]'))>100 THEN RAISE EXCEPTION 'Invalid rule set';END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'financialRules','[]')) LOOP
   IF rule-ARRAY['bindingId','rubrics','sourceReference','allocationMethod']<>'{}'::jsonb OR (rule ? 'allocationMethod' AND coalesce(rule->>'allocationMethod','') NOT IN ('UNIT','EQUAL_SPLIT')) OR jsonb_typeof(rule->'rubrics')<>'array' OR length(coalesce(rule->>'sourceReference','')) NOT BETWEEN 20 AND 1000 THEN RAISE EXCEPTION 'Allocation evidence required';END IF;
   PERFORM public.assert_ccee_data_binding(p_org,(rule->>'bindingId')::uuid,date_trunc('month',now())::date,'DRI_READ');
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(rule->'rubrics') x WHERE x NOT IN('MCP','EER','ASSOCIATIVE','PENALTY')) THEN RAISE EXCEPTION 'Unsupported financial rubric';END IF;
  END LOOP;
  FOR rule IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'calendarRules','[]')) LOOP
   IF rule-ARRAY['bindingId','codes','responsibleId','sourceReference']<>'{}'::jsonb OR jsonb_typeof(rule->'codes')<>'array' OR jsonb_array_length(rule->'codes')>100 OR length(coalesce(rule->>'sourceReference','')) NOT BETWEEN 20 AND 1000 THEN RAISE EXCEPTION 'Calendar applicability evidence required';END IF;
   PERFORM public.assert_ccee_data_binding(p_org,(rule->>'bindingId')::uuid,date_trunc('month',now())::date,'AGENDA');
   IF NOT EXISTS(SELECT 1 FROM public.organization_members WHERE organization_id=p_org AND user_id::text=rule->>'responsibleId' AND upper(status)='ACTIVE') THEN RAISE EXCEPTION 'Calendar responsible unavailable';END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(rule->'codes') code WHERE NOT EXISTS(SELECT 1 FROM public.ccee_calendar_items i JOIN public.ccee_calendar_versions cal ON cal.id=i.version_id WHERE cal.reviewed_at IS NOT NULL AND i.code=code)) THEN RAISE EXCEPTION 'Reviewed calendar code required';END IF;
  END LOOP;
  INSERT INTO public.eva_operational_policies(organization_id,enabled,actor_id,reason,discover_bindings,prepare_sources,calendar_rules,financial_rules) VALUES(p_org,(p_body->>'enabled')::boolean,p_actor,p_body->>'reason',coalesce((p_body->>'discoverBindings')::boolean,true),coalesce((p_body->>'prepareSources')::boolean,true),coalesce(p_body->'calendarRules','[]'),coalesce(p_body->'financialRules','[]'))
  ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,actor_id=excluded.actor_id,reason=excluded.reason,discover_bindings=excluded.discover_bindings,prepare_sources=excluded.prepare_sources,calendar_rules=excluded.calendar_rules,financial_rules=excluded.financial_rules,revision=eva_operational_policies.revision+1,updated_at=now() RETURNING * INTO p;
  FOR u IN SELECT * FROM public.consumer_units WHERE organization_id=p_org AND status='ACTIVE' LOOP PERFORM public.eva_flow_wake(p_org,u.customer_id,u.id,to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'),'UNIT_SYNC');
   PERFORM public.eva_flow_wake(p_org,u.customer_id,u.id,to_char(d.reference_month,'YYYY-MM'),'CLOSING') FROM public.documents d WHERE d.organization_id=p_org AND d.consumer_unit_id=u.id AND d.document_type='INVOICE_DISTRIBUTOR' AND d.file_verified AND d.reference_month>=date_trunc('month',now())-interval '12 months' AND NOT EXISTS(SELECT 1 FROM public.eva_assisted_closing_versions cv WHERE cv.organization_id=p_org AND cv.customer_id=u.customer_id AND cv.month=to_char(d.reference_month,'YYYY-MM') AND cv.report->'unitIds'?u.id AND cv.version=(SELECT max(n.version) FROM public.eva_assisted_closing_versions n WHERE n.organization_id=p_org AND n.customer_id=u.customer_id AND n.month=cv.month AND n.report->'unitIds'?u.id) AND (SELECT e.state FROM public.eva_assisted_closing_events e WHERE e.closing_id=cv.id ORDER BY e.sequence DESC LIMIT 1)='APPROVED' AND EXISTS(SELECT 1 FROM jsonb_array_elements(cv.report->'units') x WHERE x->>'id'=u.id AND x->>'documentId'=d.id AND x->>'sourceHash'=d.file_hash));END LOOP;
  reply:=to_jsonb(p);INSERT INTO public.ccee_integration_events(organization_id,actor_id,event,request_id,details) VALUES(p_org,p_actor,'EVA_OPERATIONAL_POLICY',req,jsonb_build_object('command',md5(p_body::text),'result',reply-'calendar_rules'-'financial_rules'));RETURN reply;
 END IF;
 IF p_unit IS NULL OR p_month IS NULL OR p_month!~'^20[0-9]{2}-(0[1-9]|1[0-2])$' OR NOT EXISTS(SELECT 1 FROM public.consumer_units WHERE id=p_unit AND organization_id=p_org) THEN RAISE EXCEPTION 'Unit scope required' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.eva_operational_reviews WHERE organization_id=p_org AND consumer_unit_id=p_unit AND month=p_month FOR UPDATE;
 IF p_action='status' THEN RETURN jsonb_build_object('organizationId',p_org,'enabled',coalesce(p.enabled,false),'review',to_jsonb(r),'canPrepare',rights->'canPrepare','canManage',rights->'canManage');END IF;
 IF p.enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'Operational flow disabled' USING ERRCODE='42501';END IF;
 req:=(p_body->>'requestId')::uuid;IF req IS NULL THEN RAISE EXCEPTION 'Request required';END IF;
 SELECT * INTO existing FROM public.ccee_integration_events WHERE organization_id=p_org AND request_id=req;
 IF FOUND THEN IF existing.actor_id<>p_actor OR existing.details->'command' IS DISTINCT FROM jsonb_build_object('action',p_action,'unit',p_unit,'month',p_month,'body',p_body) THEN RAISE EXCEPTION 'Changed request' USING ERRCODE='40001';END IF;RETURN existing.details->'result';END IF;
 IF p_action='ack_costs' THEN
  IF p_body-ARRAY['requestId','costId','revision','confirmed','reason']<>'{}'::jsonb OR p_body->'confirmed' IS DISTINCT FROM 'true'::jsonb OR length(coalesce(p_body->>'reason','')) NOT BETWEEN 20 AND 2000 THEN RAISE EXCEPTION 'Explicit cost coverage required';END IF;
  SELECT * INTO c FROM public.calculation_monthly_costs WHERE organization_id=p_org AND consumer_unit_id=p_unit AND month=p_month AND id=(p_body->>'costId')::uuid AND revision=(p_body->>'revision')::integer;
  IF NOT FOUND OR NOT (c.costs->'noCosts'='true'::jsonb OR EXISTS(SELECT 1 FROM jsonb_array_elements(c.costs->'items') i WHERE i->>'category'='CCEE' AND i->>'scenario'='ACL')) THEN RAISE EXCEPTION 'Cost revision changed' USING ERRCODE='40001';END IF;
  INSERT INTO public.eva_operational_reviews(organization_id,customer_id,consumer_unit_id,month,cost_ack) VALUES(p_org,c.customer_id,p_unit,p_month,jsonb_build_object('costId',c.id,'revision',c.revision,'costHash',encode(sha256(convert_to(jsonb_build_object('costs',c.costs,'source',c.source_reference,'notes',c.notes)::text,'UTF8')),'hex'),'actor',p_actor,'reason',p_body->>'reason','at',now()))
  ON CONFLICT(organization_id,consumer_unit_id,month) DO UPDATE SET cost_ack=excluded.cost_ack,revision=eva_operational_reviews.revision+1,updated_at=now() RETURNING * INTO r;
  PERFORM public.eva_flow_wake(p_org,c.customer_id,p_unit,p_month,'CLOSING');
 ELSE
  SELECT * INTO v FROM public.eva_assisted_closing_versions WHERE id=r.closing_id AND organization_id=p_org AND consumer_unit_id=p_unit AND month=p_month;
  IF v.id IS NULL OR r.closing_id IS DISTINCT FROM (p_body->>'closingId')::uuid OR r.closing_hash IS DISTINCT FROM p_body->>'hash' OR v.payload_hash IS DISTINCT FROM r.closing_hash OR EXISTS(SELECT 1 FROM public.eva_assisted_closing_versions n WHERE n.organization_id=p_org AND n.customer_id=v.customer_id AND n.month=p_month AND n.version>v.version AND n.report#>>'{scope,kind}'='UNIT' AND n.report->'unitIds' ? p_unit) THEN RAISE EXCEPTION 'Review sources changed' USING ERRCODE='40001';END IF;
  IF p_body-ARRAY['requestId','closingId','hash','reason','confirmed']<>'{}'::jsonb OR p_body->'confirmed' IS DISTINCT FROM 'true'::jsonb OR length(coalesce(p_body->>'reason','')) NOT BETWEEN 20 AND 1000 THEN RAISE EXCEPTION 'Review confirmation required';END IF;
  IF p_action='submit' THEN
   IF v.report->'approvalEligible' IS DISTINCT FROM 'true'::jsonb OR r.state NOT IN('READY_OPERATOR','RETURNED') OR (SELECT state FROM public.eva_assisted_closing_events WHERE closing_id=v.id ORDER BY sequence DESC LIMIT 1)<>'READY_FOR_REVIEW' THEN RAISE EXCEPTION 'Complete the two evidence groups before submission' USING ERRCODE='22023';END IF;
   UPDATE public.eva_operational_reviews SET state='SUBMITTED',submitted_by=p_actor,submitted_at=now(),revision=revision+1,updated_at=now() WHERE id=r.id RETURNING * INTO r;
  ELSE
   IF rights->'canManage' IS DISTINCT FROM 'true'::jsonb OR r.state<>'SUBMITTED' THEN RAISE EXCEPTION 'Manager review required' USING ERRCODE='42501';END IF;
   UPDATE public.eva_operational_reviews SET state='RETURNED',returned_by=p_actor,return_reason=p_body->>'reason',revision=revision+1,updated_at=now() WHERE id=r.id RETURNING * INTO r;
  END IF;
 END IF;
 reply:=to_jsonb(r);INSERT INTO public.ccee_integration_events(organization_id,actor_id,event,request_id,details) VALUES(p_org,p_actor,'EVA_OPERATIONAL_'||upper(p_action),req,jsonb_build_object('command',jsonb_build_object('action',p_action,'unit',p_unit,'month',p_month,'body',p_body),'result',reply));RETURN reply;
END$$;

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
