BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='60s';
CREATE TABLE public.portal_prepared_generations(organization_id text NOT NULL,customer_id text NOT NULL,generation bigint NOT NULL DEFAULT 1,needs_seed boolean NOT NULL DEFAULT true,PRIMARY KEY(organization_id,customer_id));
CREATE TABLE public.portal_prepared_views(
 cache_key text PRIMARY KEY,organization_id text NOT NULL,customer_id text NOT NULL,kind text NOT NULL CHECK(kind IN('financial','composition','usage','prices','planning')),
 query jsonb NOT NULL,unit_ids text[] NOT NULL,delegate_id text NOT NULL,delegate_role text NOT NULL,
 generation bigint NOT NULL DEFAULT 0,payload jsonb,format text NOT NULL DEFAULT 'portal-prepared/1',prepared_at timestamptz,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN('PENDING','BUILDING','READY','RETRY')),lease uuid,lease_until timestamptz,
 next_attempt timestamptz NOT NULL DEFAULT now(),requested_at timestamptz NOT NULL DEFAULT now(),attempts integer NOT NULL DEFAULT 0,
 CHECK(cardinality(unit_ids) BETWEEN 1 AND 500),CHECK(octet_length(query::text)<=22000));
CREATE INDEX portal_prepared_pending ON public.portal_prepared_views(next_attempt,requested_at);
CREATE INDEX portal_prepared_customer ON public.portal_prepared_views(organization_id,customer_id);
ALTER TABLE public.portal_prepared_generations ENABLE ROW LEVEL SECURITY;ALTER TABLE public.portal_prepared_generations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.portal_prepared_views ENABLE ROW LEVEL SECURITY;ALTER TABLE public.portal_prepared_views FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_prepared_generations,public.portal_prepared_views FROM PUBLIC,anon,authenticated,service_role;
-- Delegates are actual active external memberships, not a fabricated worker user.
CREATE FUNCTION public.portal_prepared_identity(p_org text,p_actor text,p_role text,p_customer text DEFAULT NULL,p_module text DEFAULT 'reports') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s jsonb;m record;b jsonb;old text;ids text[];scoped boolean;ctx jsonb:=portal_scope.context();BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines WHERE source_hash IS DISTINCT FROM portal_scope.function_signature(original_oid)) THEN RAISE EXCEPTION 'Portal source revision changed' USING ERRCODE='55000';END IF;
 SELECT om.*,r.permissions INTO m FROM public.organization_members om JOIN public.roles r ON r.organization_id=om.organization_id AND r.id=om.role_id AND r.scope='organization' AND r.name='consulta'
 WHERE om.organization_id=p_org AND om.user_id::text=p_actor AND om.role_id::text=p_role AND upper(om.status)='ACTIVE' AND om.affiliation_type='external';
 IF NOT FOUND OR NOT coalesce(m.permissions ? '3ebadd32-6f30-459e-8ed3-0d2843d89946',false) THEN RAISE EXCEPTION 'Portal delegate unavailable' USING ERRCODE='42501';END IF;
 -- Scoped bridge has just resolved this exact grant in the same transaction.
 IF ctx->>'enabled'='true' AND ctx->>'organizationId'=p_org AND ctx->>'userId'=p_actor AND ctx->>'roleId'=p_role AND (p_customer IS NULL OR ctx->>'customerId'=p_customer) THEN s:=ctx;
 ELSE s:=public.portal_customer_scope(p_org,p_actor,p_role,p_customer);END IF;
 scoped:=s->>'enabled'='true';
 IF NOT coalesce(scoped,false) THEN
  IF p_customer IS NOT NULL AND p_customer IS DISTINCT FROM m.exclusive_customer_id THEN RAISE EXCEPTION 'Portal customer changed' USING ERRCODE='42501';END IF;
  b:=public.client_portal_entitlement(p_org,p_actor,p_role,p_module);
  IF b->>'enabled' IS DISTINCT FROM 'true' OR b->>'customerId' IS NULL THEN RAISE EXCEPTION 'Portal license unavailable' USING ERRCODE='42501';END IF;
  s:=jsonb_build_object('enabled',true,'organizationId',p_org,'userId',p_actor,'roleId',p_role,'customerId',b->>'customerId','allUnits',true,
   'units',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'number',u.consumer_unit_number) ORDER BY u.id),'[]') FROM public.consumer_units u WHERE u.organization_id=p_org AND u.customer_id=b->>'customerId' AND u.status='ACTIVE'),
   'customers',jsonb_build_array(jsonb_build_object('id',b->>'customerId','name','')));
  s:=s||jsonb_build_object('revision',md5(s::text));
 ELSE
  old:=current_setting('energyos.portal_scope',true);s:=s||jsonb_build_object('unitIds',(SELECT jsonb_agg(u->>'id') FROM jsonb_array_elements(s->'units')u));
  PERFORM set_config('energyos.portal_scope',s::text,true);
  BEGIN b:=portal_scope.client_portal_entitlement(p_org,p_actor,p_role,p_module);EXCEPTION WHEN OTHERS THEN PERFORM set_config('energyos.portal_scope',coalesce(old,''),true);RAISE;END;
  PERFORM set_config('energyos.portal_scope',coalesce(old,''),true);
  IF b->>'enabled' IS DISTINCT FROM 'true' OR b->>'customerId' IS DISTINCT FROM s->>'customerId' THEN RAISE EXCEPTION 'Portal license unavailable' USING ERRCODE='42501';END IF;
 END IF;
 IF jsonb_array_length(s->'units') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Portal units unavailable' USING ERRCODE='42501';END IF;
 RETURN s||jsonb_build_object('permissions',m.permissions,'scoped',coalesce(scoped,false),'modules',b->'modules');
END$$;
REVOKE ALL ON FUNCTION public.portal_prepared_identity(text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.portal_prepared_view(p_org text,p_actor text,p_role text,p_kind text,p_query jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s jsonb;customer text;ids text[];selected text[];key text;revision bigint;v public.portal_prepared_views;baseline public.portal_prepared_views;canonical jsonb;chosen text[];ctx jsonb:=portal_scope.context();BEGIN
 IF p_kind NOT IN('financial','composition','usage','prices','planning') OR jsonb_typeof(p_query) IS DISTINCT FROM 'object' OR octet_length(p_query::text)>22000 THEN RAISE EXCEPTION 'Invalid prepared view' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(p_query) q WHERE jsonb_typeof(q.value)<>'string') OR p_query-(CASE p_kind WHEN 'financial' THEN ARRAY['from','to','unitIds'] WHEN 'composition' THEN ARRAY['from','to','unitId','unitIds','month','months'] WHEN 'usage' THEN ARRAY['from','to','unitId','unitIds'] WHEN 'prices' THEN ARRAY['year','unitId','unitIds'] ELSE ARRAY['unitIds'] END)<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid prepared filters' USING ERRCODE='22023';END IF;
 IF p_kind IN('financial','composition','usage') AND (coalesce(p_query->>'from','') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR coalesce(p_query->>'to','') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR p_query->>'from'>p_query->>'to' OR ((left(p_query->>'to',4)::int-left(p_query->>'from',4)::int)*12+right(p_query->>'to',2)::int-right(p_query->>'from',2)::int)>11) THEN RAISE EXCEPTION 'Invalid prepared period' USING ERRCODE='22023';END IF;
 IF p_kind='prices' AND coalesce(p_query->>'year','') !~ '^20[0-9]{2}$' THEN RAISE EXCEPTION 'Invalid prepared year' USING ERRCODE='22023';END IF;
 s:=public.portal_prepared_identity(p_org,p_actor,p_role,CASE WHEN ctx->>'organizationId'=p_org AND ctx->>'userId'=p_actor THEN ctx->>'customerId' ELSE NULL END,CASE p_kind WHEN 'prices' THEN 'energy_prices' WHEN 'planning' THEN 'forecasts' ELSE 'reports' END);customer:=s->>'customerId';
 IF ctx IS NOT NULL AND (ctx->>'organizationId' IS DISTINCT FROM p_org OR ctx->>'userId' IS DISTINCT FROM p_actor OR ctx->>'roleId' IS DISTINCT FROM p_role OR ctx->>'customerId' IS DISTINCT FROM customer OR ctx->>'revision' IS DISTINCT FROM s->>'revision') THEN RAISE EXCEPTION 'Portal scope changed' USING ERRCODE='42501';END IF;
 SELECT array_agg(u->>'id' ORDER BY u->>'id') INTO ids FROM jsonb_array_elements(s->'units')u;
 IF p_query ? 'unitId' AND p_query ? 'unitIds' THEN RAISE EXCEPTION 'Invalid unit selection' USING ERRCODE='22023';END IF;
 selected:=CASE WHEN p_query ? 'unitIds' THEN string_to_array(p_query->>'unitIds',',') WHEN p_query ? 'unitId' THEN ARRAY[p_query->>'unitId'] ELSE ids END;
 IF cardinality(selected) NOT BETWEEN 1 AND 500 OR NOT selected<@ids OR cardinality(selected)<>(SELECT count(DISTINCT x) FROM unnest(selected)x) THEN RAISE EXCEPTION 'Unit outside current grant' USING ERRCODE='42501';END IF;
 IF p_query ? 'unitIds' THEN p_query:=jsonb_set(p_query,'{unitIds}',to_jsonb(array_to_string(ARRAY(SELECT x FROM unnest(selected)x ORDER BY x),',')));END IF;
 -- The UI may explicitly send all authorized IDs. Reuse the same prewarmed
 -- default instead of preparing an identical second view on first visit.
 IF p_query ? 'unitIds' AND ARRAY(SELECT x FROM unnest(selected)x ORDER BY x)=ids AND (p_kind<>'usage' OR cardinality(ids)>1) THEN p_query:=p_query-'unitIds';END IF;
 IF p_kind<>'usage' AND p_query ? 'unitId' AND cardinality(ids)=1 AND selected=ids THEN p_query:=p_query-'unitId';END IF;
 IF p_kind='composition' AND (p_query ? 'months' OR p_query ? 'month') THEN
  canonical:=p_query-ARRAY['month','months'];chosen:=CASE WHEN p_query ? 'month' THEN ARRAY[p_query->>'month'] ELSE string_to_array(p_query->>'months',',') END;
  SELECT * INTO baseline FROM public.portal_prepared_views WHERE cache_key=md5(jsonb_build_array('portal-prepared/1',p_org,customer,p_kind,canonical,ids)::text);
  IF baseline.state='READY' AND baseline.generation=(SELECT generation FROM public.portal_prepared_generations WHERE organization_id=p_org AND customer_id=customer) AND jsonb_typeof(baseline.payload->'availableMonths')='array' AND jsonb_array_length(baseline.payload->'availableMonths')>0 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(baseline.payload->'availableMonths') m WHERE NOT m.value=ANY(chosen)) THEN p_query:=canonical;END IF;
 END IF;
 key:=md5(jsonb_build_array('portal-prepared/1',p_org,customer,p_kind,p_query,ids)::text);
 SELECT generation INTO revision FROM public.portal_prepared_generations WHERE organization_id=p_org AND customer_id=customer;
 IF NOT FOUND THEN INSERT INTO public.portal_prepared_generations(organization_id,customer_id) VALUES(p_org,customer) ON CONFLICT DO NOTHING;SELECT generation INTO revision FROM public.portal_prepared_generations WHERE organization_id=p_org AND customer_id=customer;END IF;
 SELECT * INTO v FROM public.portal_prepared_views WHERE cache_key=key;
 IF FOUND AND v.organization_id=p_org AND v.customer_id=customer AND v.unit_ids=ids AND v.generation=revision AND v.state='READY'
  AND v.format='portal-prepared/1' AND (v.kind<>'planning' OR (v.prepared_at AT TIME ZONE 'America/Sao_Paulo')::date=(now() AT TIME ZONE 'America/Sao_Paulo')::date) THEN
  RETURN jsonb_build_object('state','READY','format',v.format,'revision',revision,'preparedAt',v.prepared_at,'payload',v.payload);
 END IF;
 IF v.cache_key IS NOT NULL AND v.state='BUILDING' AND v.lease_until>now() THEN RETURN jsonb_build_object('state','PREPARING','format','portal-prepared/1','revision',revision);END IF;
 IF v.cache_key IS NULL AND (SELECT count(*) FROM public.portal_prepared_views WHERE organization_id=p_org AND customer_id=customer)>=2000 THEN RAISE EXCEPTION 'Prepared selections capacity reached' USING ERRCODE='22023';END IF;
 INSERT INTO public.portal_prepared_views(cache_key,organization_id,customer_id,kind,query,unit_ids,delegate_id,delegate_role)
 VALUES(key,p_org,customer,p_kind,p_query,ids,p_actor,p_role)
 ON CONFLICT(cache_key) DO UPDATE SET requested_at=clock_timestamp(),delegate_id=excluded.delegate_id,delegate_role=excluded.delegate_role,
  next_attempt=CASE WHEN portal_prepared_views.state='BUILDING' AND portal_prepared_views.lease_until>now() THEN portal_prepared_views.next_attempt ELSE least(portal_prepared_views.next_attempt,now()) END;
 RETURN jsonb_build_object('state','PREPARING','format','portal-prepared/1','revision',revision);
END$$;
REVOKE ALL ON FUNCTION public.portal_prepared_view(text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_prepared_view(text,text,text,text,jsonb) TO service_role;

CREATE FUNCTION public.portal_prepared_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v public.portal_prepared_views;s jsonb;revision bigint;BEGIN
 FOR v IN SELECT p.* FROM public.portal_prepared_views p JOIN public.portal_prepared_generations g USING(organization_id,customer_id)
 WHERE (p.state<>'READY' OR p.generation<>g.generation OR (p.kind='planning' AND (p.prepared_at AT TIME ZONE 'America/Sao_Paulo')::date<>(now() AT TIME ZONE 'America/Sao_Paulo')::date))
 AND p.next_attempt<=now() AND (p.lease_until IS NULL OR p.lease_until<=now()) ORDER BY p.requested_at,p.cache_key LIMIT 10 FOR UPDATE OF p SKIP LOCKED LOOP
  BEGIN s:=public.portal_prepared_identity(v.organization_id,v.delegate_id,v.delegate_role,v.customer_id,CASE v.kind WHEN 'prices' THEN 'energy_prices' WHEN 'planning' THEN 'forecasts' ELSE 'reports' END);
   IF ARRAY(SELECT u->>'id' FROM jsonb_array_elements(s->'units')u ORDER BY u->>'id') IS DISTINCT FROM v.unit_ids THEN RAISE EXCEPTION 'Delegate scope changed' USING ERRCODE='42501';END IF;
  EXCEPTION WHEN SQLSTATE '42501' THEN UPDATE public.portal_prepared_generations SET needs_seed=true WHERE organization_id=v.organization_id AND customer_id=v.customer_id;UPDATE public.portal_prepared_views SET state='RETRY',next_attempt=now()+interval '5 minutes',lease=NULL,lease_until=NULL WHERE cache_key=v.cache_key;CONTINUE;END;
  SELECT generation INTO revision FROM public.portal_prepared_generations WHERE organization_id=v.organization_id AND customer_id=v.customer_id;
  UPDATE public.portal_prepared_views SET state='BUILDING',lease=gen_random_uuid(),lease_until=now()+interval '120 seconds',attempts=attempts+1 WHERE cache_key=v.cache_key RETURNING * INTO v;
  RETURN jsonb_build_object('key',v.cache_key,'organizationId',v.organization_id,'customerId',v.customer_id,'userId',v.delegate_id,'roleId',v.delegate_role,'scope',s-ARRAY['permissions','scoped'],'scoped',s->'scoped','permissions',s->'permissions','kind',v.kind,'query',v.query,'lease',v.lease,'generation',revision);
 END LOOP;RETURN NULL;
END$$;
REVOKE ALL ON FUNCTION public.portal_prepared_claim() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_prepared_claim() TO service_role;
CREATE FUNCTION public.portal_prepared_finish(p_key text,p_lease uuid,p_generation bigint,p_payload jsonb,p_failed boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v public.portal_prepared_views;s jsonb;revision bigint;BEGIN
 IF p_failed IS NULL OR p_generation IS NULL THEN RAISE EXCEPTION 'Lease confirmation required' USING ERRCODE='22023';END IF;
 SELECT * INTO v FROM public.portal_prepared_views WHERE cache_key=p_key AND state='BUILDING' AND lease=p_lease FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('accepted',false);END IF;
 SELECT generation INTO revision FROM public.portal_prepared_generations WHERE organization_id=v.organization_id AND customer_id=v.customer_id FOR SHARE;
 IF NOT p_failed THEN
  s:=public.portal_prepared_identity(v.organization_id,v.delegate_id,v.delegate_role,v.customer_id,CASE v.kind WHEN 'prices' THEN 'energy_prices' WHEN 'planning' THEN 'forecasts' ELSE 'reports' END);
  IF ARRAY(SELECT u->>'id' FROM jsonb_array_elements(s->'units')u ORDER BY u->>'id') IS DISTINCT FROM v.unit_ids THEN p_failed:=true;END IF;
 END IF;
 IF p_failed OR revision<>p_generation OR v.lease_until<now() THEN
  UPDATE public.portal_prepared_views SET state='RETRY',lease=NULL,lease_until=NULL,next_attempt=now()+CASE WHEN revision<>p_generation THEN interval '1 second' ELSE interval '30 seconds' END WHERE cache_key=p_key;
  RETURN jsonb_build_object('accepted',false);
 END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>16000000 OR (v.kind='composition' AND p_payload ?| ARRAY['corrections','correctionTotal','paymentDeclarations','paymentNotice']) THEN RAISE EXCEPTION 'Invalid prepared projection' USING ERRCODE='22023';END IF;
 UPDATE public.portal_prepared_views SET generation=revision,payload=p_payload,prepared_at=clock_timestamp(),state='READY',lease=NULL,lease_until=NULL,next_attempt=now() WHERE cache_key=p_key;
 RETURN jsonb_build_object('accepted',true);
END$$;
REVOKE ALL ON FUNCTION public.portal_prepared_finish(text,uuid,bigint,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_prepared_finish(text,uuid,bigint,jsonb,boolean) TO service_role;

-- Aggregate legacy metadata in one database statement instead of returning one
-- identical payload per unit. Payload integrity is still verified in the backend.
CREATE FUNCTION public.portal_prepared_legacy_index(p_org text,p_actor text,p_role text,p_from text,p_to text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s jsonb;ctx jsonb:=portal_scope.context();BEGIN
 s:=public.portal_prepared_identity(p_org,p_actor,p_role,CASE WHEN ctx->>'organizationId'=p_org AND ctx->>'userId'=p_actor THEN ctx->>'customerId' ELSE NULL END);
 IF p_from !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR p_to !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR p_from>p_to OR (left(p_to,4)::int-left(p_from,4)::int)*12+right(p_to,2)::int-right(p_from,2)::int>11 THEN RAISE EXCEPTION 'Invalid period' USING ERRCODE='22023';END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY month),'[]') FROM (
  SELECT DISTINCT financial_group_id,customer_id,month,version_number,status,validation_status,financial_hash FROM public.monthly_energy_settlements m
  WHERE organization_id=p_org AND customer_id=s->>'customerId' AND financial_format='financial-settlement-1.0' AND status='PUBLISHED' AND validation_status='VALIDATED'
   AND month>=(p_from||'-01')::date AND month<=(p_to||'-01')::date AND version_number=(SELECT max(z.version_number) FROM public.monthly_energy_settlements z WHERE z.organization_id=m.organization_id AND z.customer_id=m.customer_id AND z.month=m.month AND z.financial_format=m.financial_format AND z.status='PUBLISHED' AND z.validation_status='VALIDATED'))x);
END$$;
REVOKE ALL ON FUNCTION public.portal_prepared_legacy_index(text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_prepared_legacy_index(text,text,text,text,text) TO service_role;

-- Prepare shared default screens before the next visit. One bounded customer per
-- worker turn; identity and license remain live for each delegate and each read.
CREATE FUNCTION public.portal_prepared_seed(p_kinds jsonb DEFAULT '["financial","composition","usage","prices","planning"]'::jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g public.portal_prepared_generations;m record;s jsonb;ids text[];y text;k text;q jsonb;key text;seen text[]:='{}';cohort text;BEGIN
 IF jsonb_typeof(p_kinds) IS DISTINCT FROM 'array' OR jsonb_array_length(p_kinds)>5 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_kinds) x WHERE x.value NOT IN('financial','composition','usage','prices','planning')) THEN RAISE EXCEPTION 'Invalid preparation kinds' USING ERRCODE='22023';END IF;
 SELECT * INTO g FROM public.portal_prepared_generations WHERE needs_seed ORDER BY organization_id,customer_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN false;END IF;
 FOR m IN SELECT om.user_id::text AS actor,om.role_id::text AS role FROM public.organization_members om JOIN public.roles r ON r.organization_id=om.organization_id AND r.id=om.role_id AND r.name='consulta' AND r.scope='organization'
 WHERE om.organization_id=g.organization_id AND upper(om.status)='ACTIVE' AND om.affiliation_type='external' AND (om.exclusive_customer_id=g.customer_id OR EXISTS(SELECT 1 FROM public.portal_customer_access a WHERE a.organization_id=om.organization_id AND a.user_id=om.user_id AND a.customer_id=g.customer_id AND a.active)) ORDER BY om.user_id LOOP
  BEGIN s:=public.portal_prepared_identity(g.organization_id,m.actor,m.role,g.customer_id,NULL);EXCEPTION WHEN SQLSTATE '42501' THEN CONTINUE;END;
  SELECT array_agg(u->>'id' ORDER BY u->>'id') INTO ids FROM jsonb_array_elements(s->'units')u;
  cohort:=md5(to_jsonb(ids)::text);IF cohort=ANY(seen) THEN CONTINUE;END IF;seen:=array_append(seen,cohort);
  FOR y IN SELECT DISTINCT year FROM (SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY') AS year UNION ALL SELECT left(v.month::text,4) FROM public.eva_closing_publications p JOIN public.eva_assisted_closing_versions v ON v.organization_id=p.organization_id AND v.id=p.closing_id WHERE p.organization_id=g.organization_id AND p.customer_id=g.customer_id UNION ALL SELECT left(month::text,4) FROM public.monthly_energy_settlements WHERE organization_id=g.organization_id AND customer_id=g.customer_id AND status='PUBLISHED') years WHERE year ~ '^20[0-9]{2}$' LOOP
   FOR k IN SELECT value FROM jsonb_array_elements_text(p_kinds) LOOP
    IF NOT coalesce(s->'modules' ? CASE k WHEN 'prices' THEN 'energy_prices' WHEN 'planning' THEN 'forecasts' ELSE 'reports' END,false) THEN CONTINUE;END IF;
    q:=CASE k WHEN 'planning' THEN '{}'::jsonb WHEN 'prices' THEN jsonb_build_object('year',y) ELSE jsonb_build_object('from',y||'-01','to',y||'-12') END;
    IF k='usage' AND cardinality(ids)=1 THEN q:=q||jsonb_build_object('unitIds',ids[1]);END IF;
    key:=md5(jsonb_build_array('portal-prepared/1',g.organization_id,g.customer_id,k,q,ids)::text);
    IF NOT EXISTS(SELECT 1 FROM public.portal_prepared_views WHERE cache_key=key) THEN
     IF (SELECT count(*) FROM public.portal_prepared_views WHERE organization_id=g.organization_id AND customer_id=g.customer_id)>=2000 THEN RAISE EXCEPTION 'Prepared selections capacity reached' USING ERRCODE='22023';END IF;
     INSERT INTO public.portal_prepared_views(cache_key,organization_id,customer_id,kind,query,unit_ids,delegate_id,delegate_role) VALUES(key,g.organization_id,g.customer_id,k,q,ids,m.actor,m.role) ON CONFLICT DO NOTHING;
    ELSE UPDATE public.portal_prepared_views SET delegate_id=m.actor,delegate_role=m.role,next_attempt=least(next_attempt,now()) WHERE cache_key=key AND (lease_until IS NULL OR lease_until<=now());END IF;
   END LOOP;
  END LOOP;
 END LOOP;
 UPDATE public.portal_prepared_generations SET needs_seed=false WHERE organization_id=g.organization_id AND customer_id=g.customer_id;
 RETURN true;
END$$;
REVOKE ALL ON FUNCTION public.portal_prepared_seed(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.portal_prepared_seed(jsonb) TO service_role;
INSERT INTO public.portal_prepared_generations(organization_id,customer_id)
 SELECT organization_id,customer_id FROM public.eva_closing_publications UNION SELECT organization_id,customer_id FROM public.monthly_energy_settlements WHERE status='PUBLISHED' ON CONFLICT DO NOTHING;

-- Every invalidation is transactional with the underlying publication/change.
CREATE FUNCTION public.portal_prepared_invalidate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE row_data jsonb;org text;customer text;BEGIN
 row_data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;org:=row_data->>'organization_id';customer:=row_data->>'customer_id';
 IF TG_TABLE_NAME='eva_assisted_closing_events' AND NOT EXISTS(SELECT 1 FROM public.eva_closing_publications WHERE organization_id=org AND closing_id=(row_data->>'closing_id')::uuid) THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;END IF;
 IF TG_TABLE_NAME='monthly_energy_settlements' AND TG_OP<>'DELETE' AND row_data->>'status'<>'PUBLISHED' THEN
  IF TG_OP='INSERT' OR to_jsonb(OLD)->>'status'<>'PUBLISHED' THEN RETURN NEW;END IF;
 END IF;
 IF TG_TABLE_NAME='ccee_integration_jobs' AND TG_OP<>'DELETE' AND row_data->>'state' NOT IN('SUCCEEDED','PARTIAL') THEN
  IF TG_OP='INSERT' OR to_jsonb(OLD)->>'state' NOT IN('SUCCEEDED','PARTIAL') THEN RETURN NEW;END IF;
 END IF;
 IF customer IS NULL AND row_data->>'closing_id' IS NOT NULL THEN SELECT customer_id INTO customer FROM public.eva_assisted_closing_versions WHERE organization_id=org AND id=(row_data->>'closing_id')::uuid;END IF;
 IF customer IS NULL AND row_data->>'publication_id' IS NOT NULL THEN SELECT customer_id INTO customer FROM public.eva_closing_publications WHERE organization_id=org AND id=(row_data->>'publication_id')::uuid;END IF;
 IF org IS NULL AND TG_TABLE_NAME IN('ccee_pld_publications','energy_price_pld_monthly') THEN UPDATE public.portal_prepared_generations SET generation=generation+1,needs_seed=true;END IF;
 IF org IS NOT NULL THEN
  IF customer IS NOT NULL THEN INSERT INTO public.portal_prepared_generations(organization_id,customer_id) VALUES(org,customer) ON CONFLICT(organization_id,customer_id) DO UPDATE SET generation=portal_prepared_generations.generation+1,needs_seed=true;
  ELSE UPDATE public.portal_prepared_generations SET generation=generation+1,needs_seed=true WHERE organization_id=org;END IF;
 END IF;RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END$$;
REVOKE ALL ON FUNCTION public.portal_prepared_invalidate() FROM PUBLIC,anon,authenticated,service_role;
DO $triggers$DECLARE name text;BEGIN
 FOREACH name IN ARRAY ARRAY['eva_closing_publications','eva_closing_publication_events','eva_assisted_closing_events','monthly_energy_settlements','energy_forecast_runs','energy_forecast_events','energy_forecast_histories','energy_forecast_history_reviews','ccee_integration_jobs','ccee_unit_authorizations','energy_contracts','supplier_billing_rules','operation_records','energy_price_baselines','ccee_pld_publications','energy_price_pld_monthly','consumer_units','documents','portal_customer_access','client_portal_licenses'] LOOP
  IF to_regclass('public.'||name) IS NOT NULL THEN EXECUTE format('CREATE TRIGGER portal_prepared_invalidation AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.portal_prepared_invalidate()',name);END IF;
 END LOOP;
END $triggers$;
-- Compact the repeated legacy customer payload before JSON transport. Modern
-- immutable unit facts and every original integrity predicate stay unchanged.
DO $compact$DECLARE ns text;target oid;d text;old text;replacement text;BEGIN
 FOREACH ns IN ARRAY ARRAY['public','portal_scope'] LOOP
  SELECT p.oid INTO STRICT target FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=ns AND p.proname='read_portal_financial_components_v2';
  d:=pg_get_functiondef(target);
  IF strpos(d,'jsonb_agg(jsonb_build_object(''legacyPayload''')=0 OR strpos(d,'''unitId'',u.id,''name'',u.name')=0 THEN RAISE EXCEPTION 'Review legacy component projection';END IF;
  d:=replace(d,'FUNCTION '||ns||'.read_portal_financial_components_v2(','FUNCTION '||ns||'.portal_prepared_components(');
  d:=replace(d,'jsonb_agg(jsonb_build_object(''legacyPayload''','jsonb_agg(DISTINCT jsonb_build_object(''legacyPayload''');
  replacement:='''legacyUnitIds'',(SELECT coalesce(jsonb_agg(cu.id ORDER BY cu.id),''[]'') FROM '||ns||'.consumer_units cu WHERE cu.organization_id=p_org AND cu.customer_id=p_customer AND cu.status=''ACTIVE'' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(modern) mr WHERE mr->>''month''=to_char(f.month,''YYYY-MM'') AND mr->>''unitId''=cu.id) AND EXISTS(SELECT 1 FROM jsonb_array_elements(f.financial_payload#>''{financial,units}'') pu WHERE pu->>''id''=cu.id))';
  replacement:=replacement||',''legacyUnitNames'',(SELECT coalesce(jsonb_object_agg(cu.id,cu.name),''{}'') FROM '||ns||'.consumer_units cu WHERE cu.organization_id=p_org AND cu.customer_id=p_customer AND cu.status=''ACTIVE'' AND EXISTS(SELECT 1 FROM jsonb_array_elements(f.financial_payload#>''{financial,units}'') pu WHERE pu->>''id''=cu.id))';
  d:=replace(d,'''unitId'',u.id,''name'',u.name',replacement);EXECUTE d;
  EXECUTE format('REVOKE ALL ON FUNCTION %I.portal_prepared_components(text,text,text,boolean,boolean,text,text,text) FROM PUBLIC,anon,authenticated,service_role',ns);
 END LOOP;
 GRANT EXECUTE ON FUNCTION public.portal_prepared_components(text,text,text,boolean,boolean,text,text,text) TO service_role;
 INSERT INTO portal_scope.routines(original_oid,original_name,source_hash,root) SELECT p.oid,p.proname,portal_scope.function_signature(p.oid),true FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname='portal_prepared_components';
END $compact$;
-- Register only read entry points in the existing authenticated scoped bridge.
DO $runtime$DECLARE name text;target oid;d text;BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines WHERE source_hash IS DISTINCT FROM portal_scope.function_signature(original_oid)) THEN RAISE EXCEPTION 'Review portal source revisions';END IF;
 INSERT INTO portal_scope.routines(original_oid,original_name,source_hash,root) SELECT p.oid,p.proname,portal_scope.function_signature(p.oid),false FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname='portal_prepared_identity';
 FOREACH name IN ARRAY ARRAY['portal_prepared_view','portal_prepared_legacy_index'] LOOP
  SELECT oid INTO STRICT target FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=name;
  d:=replace(pg_get_functiondef(target),'FUNCTION public.'||name||'(','FUNCTION portal_scope.'||name||'(');EXECUTE d;
  EXECUTE format('REVOKE ALL ON FUNCTION portal_scope.%I(%s) FROM PUBLIC,anon,authenticated,service_role',name,oidvectortypes((SELECT proargtypes FROM pg_proc WHERE oid=target)));
  INSERT INTO portal_scope.routines(original_oid,original_name,source_hash,root) VALUES(target,name,portal_scope.function_signature(target),true);
 END LOOP;
END $runtime$;
NOTIFY pgrst,'reload schema';
COMMIT;
