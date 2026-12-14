BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.tariff_intelligence_entitlements
 ADD COLUMN unit_limit integer CHECK(unit_limit BETWEEN 1 AND 100000);
CREATE TABLE public.tariff_intelligence_core_binding(
 organization_id text PRIMARY KEY REFERENCES public.organizations(id),
 customer_cnpj text NOT NULL UNIQUE CHECK(customer_cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
 core_subscription_id uuid UNIQUE,
 commercial_scope jsonb,
 revision integer NOT NULL DEFAULT 0 CHECK(revision>=0)
);
CREATE TABLE public.tariff_intelligence_core_receipts(
 event_id uuid PRIMARY KEY,
 organization_id text NOT NULL REFERENCES public.tariff_intelligence_core_binding(organization_id),
 revision integer NOT NULL,
 body_hash text NOT NULL,
 result jsonb NOT NULL,
 UNIQUE(organization_id, revision)
);
ALTER TABLE public.tariff_intelligence_core_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tariff_intelligence_core_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tariff_intelligence_core_binding,public.tariff_intelligence_core_receipts
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.core_tariff_intelligence_sync(p_actor uuid,p_body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 target public.tariff_intelligence_core_binding;
 prior public.tariff_intelligence_core_receipts;
 base public.licenses;
 current_grant public.tariff_intelligence_entitlements;
 verified_state jsonb;
 module_key text;
 response jsonb;
 today date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;
 until_date date;
 core_id uuid:=(p_body->>'coreSubscriptionId')::uuid;
 receipt_id uuid:=(p_body->>'eventId')::uuid;
 event_revision integer:=(p_body->>'revision')::integer;
 unit_count integer:=(p_body#>>'{plan,tariffIntelligence,licensedUnits}')::integer;
 cycles integer:=(CASE p_body#>>'{payment,cycle}' WHEN 'YEARLY' THEN 12 ELSE 1 END);
 receipt_hash text;
 captured_scope jsonb;
 enabled_now boolean;
BEGIN
 PERFORM public.platform_team_owner(p_actor);
 PERFORM public.assert_license_platform_actor(p_actor);
 IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text)>32768 OR
    core_id IS NULL OR receipt_id IS NULL OR event_revision IS NULL OR event_revision NOT BETWEEN 1 AND 100000000 OR
    unit_count IS NULL OR unit_count NOT BETWEEN 1 AND 100000 OR
    unit_count IS DISTINCT FROM (p_body#>>'{plan,limits,units}')::integer OR
    (p_body#>>'{plan,tariffIntelligence,monthlyUnitCents}') IS DISTINCT FROM '20900' OR
    (p_body#>>'{payment,amountCents}')::bigint < 20900::bigint*unit_count*cycles OR
    p_body#>>'{contract,environment}' IS DISTINCT FROM 'production' OR
    coalesce(p_body#>>'{contract,contentHash}','') !~ '^[a-f0-9]{64}$' OR
    coalesce(p_body#>>'{contract,signedPdfHash}','') !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'Invalid tariff agreement' USING ERRCODE='22023';
 END IF;
 SELECT * INTO target FROM public.tariff_intelligence_core_binding
 WHERE customer_cnpj=p_body#>>'{customer,cnpj}' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Buyer outside tariff pilot' USING ERRCODE='42501';END IF;
 receipt_hash:=encode(sha256(convert_to(p_body::text,'UTF8')),'hex');
 SELECT * INTO prior FROM public.tariff_intelligence_core_receipts WHERE event_id=receipt_id;
 IF FOUND THEN
  IF prior.body_hash IS DISTINCT FROM receipt_hash OR prior.organization_id IS DISTINCT FROM target.organization_id
   THEN RAISE EXCEPTION 'Changed tariff receipt' USING ERRCODE='P3660';END IF;
  RETURN prior.result;
 END IF;
 captured_scope:=jsonb_build_object('contract',p_body->'contract','plan',p_body->'plan',
  'subscription',p_body#>'{payment,subscriptionId}','payer',p_body#>'{payment,customerId}',
  'cycle',p_body#>'{payment,cycle}','source',p_body->'source');
 IF event_revision<=target.revision OR target.core_subscription_id IS NOT NULL AND
  (target.core_subscription_id IS DISTINCT FROM core_id OR target.commercial_scope IS DISTINCT FROM captured_scope)
  THEN RAISE EXCEPTION 'Changed tariff agreement or revision' USING ERRCODE='P3660';END IF;
 IF (p_body#>>'{payment,verifiedAt}')::timestamptz NOT BETWEEN now()-interval '15 minutes' AND now()+interval '5 minutes'
   OR (p_body#>>'{contract,verifiedAt}')::timestamptz>now()+interval '5 minutes'
   OR p_body#>>'{payment,cycle}' NOT IN('MONTHLY','YEARLY') THEN
  RAISE EXCEPTION 'Refresh tariff payment evidence' USING ERRCODE='P3660';
 END IF;
 SELECT * INTO STRICT base FROM public.licenses
 WHERE organization_id=target.organization_id AND active AND lower(status)='active'
 AND start_date<=today AND (end_date IS NULL OR end_date>=today);
 FOR module_key IN SELECT key FROM jsonb_each(p_body#>'{plan,modules}') WHERE value='true'::jsonb LOOP
  IF to_jsonb(base)->module_key IS DISTINCT FROM 'true'::jsonb
   THEN RAISE EXCEPTION 'Optional module requires separate entitlement for this existing organization' USING ERRCODE='P3660';END IF;
 END LOOP;
 until_date:=(p_body#>>'{billing,paidThrough}')::date;
 IF until_date>today+(CASE p_body#>>'{payment,cycle}' WHEN 'YEARLY' THEN 400 ELSE 40 END)
  THEN RAISE EXCEPTION 'Invalid payment coverage' USING ERRCODE='22023';END IF;
 verified_state:=public.platform_core_billing_state(p_body->'billing',today);
 enabled_now:=verified_state->>'state' IN('active','grace');
 IF (target.core_subscription_id IS NULL OR enabled_now) AND
  coalesce(p_body#>>'{payment,status}','') NOT IN('CONFIRMED','RECEIVED') THEN
  RAISE EXCEPTION 'Confirmed tariff payment required' USING ERRCODE='42501';
 END IF;
 IF target.core_subscription_id IS NULL AND verified_state->>'state'<>'active'
  THEN RAISE EXCEPTION 'Active tariff payment required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tariff-intelligence:'||target.organization_id,0));
 SELECT * INTO current_grant FROM public.tariff_intelligence_entitlements WHERE organization_id=target.organization_id FOR UPDATE;
 INSERT INTO public.tariff_intelligence_entitlements(organization_id,enabled,starts_on,ends_on,license_reference,revision,unit_limit)
 VALUES(target.organization_id,enabled_now,today,greatest(today,coalesce(until_date,today)+7),
  'Energy Core · '||core_id,coalesce(current_grant.revision,0)+1,unit_count)
 ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,ends_on=excluded.ends_on,
  revision=excluded.revision,license_reference=excluded.license_reference,unit_limit=excluded.unit_limit,updated_at=now();
 UPDATE public.tariff_intelligence_core_binding SET core_subscription_id=core_id,commercial_scope=captured_scope,
  revision=event_revision WHERE organization_id=target.organization_id;
 response:=jsonb_build_object('organizationId',target.organization_id,'licenseId',base.id,
  'revision',event_revision,'state',verified_state->>'state','welcomeId',NULL);
 INSERT INTO public.tariff_intelligence_core_receipts VALUES(receipt_id,target.organization_id,event_revision,receipt_hash,response);
 INSERT INTO public.audit_logs(id,organization_id,user_id,action,resource_type,resource_id,changes,status)
 VALUES(gen_random_uuid()::text,target.organization_id,p_actor,'UPDATE','tariff_intelligence_entitlement',
  target.organization_id,jsonb_build_object('subscription',core_id,'event',receipt_id,'state',verified_state->>'state',
   'units',unit_count,'oldRevision',current_grant.revision),'success');
 RETURN response;
END$$;
REVOKE ALL ON FUNCTION public.core_tariff_intelligence_sync(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.core_tariff_intelligence_sync(uuid,jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.save_tariff_intelligence_entitlement(
 p_org text,p_actor uuid,p_enabled boolean,p_start date,p_end date,p_reference text,p_revision integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior public.tariff_intelligence_entitlements; saved public.tariff_intelligence_entitlements;
BEGIN
 PERFORM public.assert_license_platform_actor(p_actor);
 IF NOT EXISTS(SELECT 1 FROM public.platform_organization_sessions s WHERE s.organization_id=p_org
    AND s.user_id::text=p_actor::text AND s.revoked_at IS NULL AND s.expires_at>now())
    OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=p_org AND deleted_at IS NULL) THEN
  RAISE EXCEPTION 'Authorized organization context required' USING ERRCODE='42501';
 END IF;
 IF p_enabled IS NULL OR p_start IS NULL OR p_revision IS NULL OR p_revision<0
    OR p_end<p_start OR length(coalesce(btrim(p_reference),'')) NOT BETWEEN 5 AND 300 THEN
  RAISE EXCEPTION 'Invalid entitlement' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tariff-intelligence:'||p_org,0));
 IF EXISTS(SELECT 1 FROM public.tariff_intelligence_core_binding
  WHERE organization_id=p_org AND core_subscription_id IS NOT NULL) THEN
  RAISE EXCEPTION 'Tariff entitlement managed by Core billing' USING ERRCODE='42501';
 END IF;
 SELECT * INTO prior FROM public.tariff_intelligence_entitlements WHERE organization_id=p_org FOR UPDATE;
 IF coalesce(prior.revision,0)<>p_revision THEN
  RAISE EXCEPTION 'Review current revision' USING ERRCODE='40001';
 END IF;
 INSERT INTO public.tariff_intelligence_entitlements(organization_id,enabled,starts_on,ends_on,license_reference,revision)
 VALUES(p_org,p_enabled,p_start,p_end,btrim(p_reference),p_revision+1)
 ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,starts_on=excluded.starts_on,ends_on=excluded.ends_on,
  license_reference=excluded.license_reference,revision=excluded.revision,updated_at=now()
 RETURNING * INTO saved;
 INSERT INTO public.audit_logs(id,organization_id,user_id,action,resource_type,resource_id,changes,status)
 VALUES(gen_random_uuid()::text,p_org,p_actor,'UPDATE','tariff_intelligence_entitlement',p_org,
  jsonb_build_object('before',to_jsonb(prior),'after',to_jsonb(saved)),'success');
 RETURN to_jsonb(saved);
END$$;

NOTIFY pgrst,'reload schema';
COMMIT;
