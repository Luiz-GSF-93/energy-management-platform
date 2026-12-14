BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE TABLE public.tariff_intelligence_entitlements (
 organization_id text PRIMARY KEY REFERENCES public.organizations(id),
 enabled boolean NOT NULL, starts_on date NOT NULL, ends_on date,
 license_reference text NOT NULL CHECK(length(btrim(license_reference)) BETWEEN 5 AND 300),
 revision integer NOT NULL CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends_on IS NULL OR ends_on>=starts_on)
);
ALTER TABLE public.tariff_intelligence_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tariff_intelligence_entitlements FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.tariff_intelligence_entitlements TO service_role;

CREATE FUNCTION public.save_tariff_intelligence_entitlement(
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
REVOKE ALL ON FUNCTION public.save_tariff_intelligence_entitlement(text,uuid,boolean,date,date,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_tariff_intelligence_entitlement(text,uuid,boolean,date,date,text,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
