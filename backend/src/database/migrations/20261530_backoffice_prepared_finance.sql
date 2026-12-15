BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.backoffice_prepared_finance (
 organization_id text NOT NULL,
 year integer NOT NULL CHECK (year BETWEEN 2000 AND 2199),
 source_revision text,
 payload jsonb,
 prepared_at timestamptz,
 lease uuid,
 lease_until timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id, year)
);
ALTER TABLE public.backoffice_prepared_finance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backoffice_prepared_finance FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.backoffice_prepared_finance FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.backoffice_finance_revision(p_org text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT md5(jsonb_build_array('backoffice-finance/1',
  (SELECT coalesce(jsonb_agg(jsonb_build_array(g.customer_id,g.generation) ORDER BY g.customer_id),'[]'::jsonb)
   FROM public.portal_prepared_generations g WHERE g.organization_id=p_org),
  (SELECT coalesce(jsonb_agg(jsonb_build_array(c.id,c.status,c.deleted_at) ORDER BY c.id),'[]'::jsonb)
   FROM public.customers c WHERE c.organization_id=p_org))::text)
$$;

CREATE FUNCTION public.backoffice_finance_licensed(p_org text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.organizations WHERE id=p_org AND deleted_at IS NULL)
  AND (SELECT count(*)=1 AND bool_and(l.free_market_management IS TRUE)
       FROM public.licenses l WHERE l.organization_id=p_org AND l.active AND lower(l.status)='active'
        AND l.start_date<=CURRENT_DATE AND (l.end_date IS NULL OR l.end_date>=CURRENT_DATE))
$$;

-- Full-organization readers get the same numbers. A worker may only build
-- on behalf of an actual active internal member with the full report grant.
CREATE FUNCTION public.backoffice_finance_delegates(p_org text)
RETURNS TABLE(actor text, role_id text, role_name text, permissions jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT m.user_id::text,r.id::text,r.name::text,r.permissions
 FROM public.organization_members m
 JOIN public.roles r ON r.id=m.role_id AND r.organization_id=m.organization_id
 WHERE m.organization_id=p_org AND upper(m.status)='ACTIVE' AND m.affiliation_type='internal'
 AND m.exclusive_customer_id IS NULL AND m.permission_limit IS NULL
 AND r.scope='organization' AND r.name IN ('admin_org','gestor','operacional')
 AND r.permissions @> '["3ebadd32-6f30-459e-8ed3-0d2843d89946","60f9690a-145b-4dba-b23f-9f945baca296"]'::jsonb
 AND (SELECT count(*) FROM public.organization_members m2 WHERE m2.organization_id=p_org
      AND m2.user_id=m.user_id AND upper(m2.status)='ACTIVE')=1
$$;

CREATE FUNCTION public.backoffice_finance_view(p_org text,p_actor text,p_role text,p_platform boolean,p_year integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v public.backoffice_prepared_finance;
BEGIN
 IF p_year NOT BETWEEN 2000 AND 2199 OR NOT public.backoffice_finance_licensed(p_org) THEN
  RAISE EXCEPTION 'Report license unavailable' USING ERRCODE='42501';
 END IF;
 IF p_platform THEN
  PERFORM public.assert_license_platform_actor(p_actor::uuid);
  IF NOT EXISTS(SELECT 1 FROM public.platform_organization_sessions WHERE organization_id=p_org
     AND user_id::text=p_actor AND revoked_at IS NULL AND expires_at>now()) THEN
   RAISE EXCEPTION 'Report organization session unavailable' USING ERRCODE='42501';
  END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM public.backoffice_finance_delegates(p_org) d WHERE d.actor=p_actor AND d.role_id=p_role) THEN
  RETURN NULL;
 END IF;
 SELECT * INTO v FROM public.backoffice_prepared_finance WHERE organization_id=p_org AND year=p_year;
 IF v.payload IS NOT NULL AND v.source_revision=public.backoffice_finance_revision(p_org) THEN
  RETURN v.payload;
 END IF;
 IF EXISTS(SELECT 1 FROM public.backoffice_finance_delegates(p_org)) THEN
  INSERT INTO public.backoffice_prepared_finance(organization_id,year) VALUES(p_org,p_year) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NULL;
END$$;

CREATE FUNCTION public.backoffice_finance_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v public.backoffice_prepared_finance; d record;
BEGIN
 -- Seed the ordinary dashboard year independently of browser traffic.
 INSERT INTO public.backoffice_prepared_finance(organization_id,year)
 SELECT o.id,extract(year FROM now() AT TIME ZONE 'America/Sao_Paulo')::int
 FROM public.organizations o
 WHERE o.deleted_at IS NULL AND public.backoffice_finance_licensed(o.id)
 AND EXISTS(SELECT 1 FROM public.backoffice_finance_delegates(o.id))
 AND NOT EXISTS(SELECT 1 FROM public.backoffice_prepared_finance s WHERE s.organization_id=o.id
                AND s.year=extract(year FROM now() AT TIME ZONE 'America/Sao_Paulo')::int)
 ON CONFLICT DO NOTHING;
 SELECT s.* INTO v FROM public.backoffice_prepared_finance s
 WHERE s.next_attempt_at<=now() AND (s.lease_until IS NULL OR s.lease_until<=now())
 AND public.backoffice_finance_licensed(s.organization_id)
 AND EXISTS(SELECT 1 FROM public.backoffice_finance_delegates(s.organization_id))
 AND (s.payload IS NULL OR s.source_revision IS DISTINCT FROM public.backoffice_finance_revision(s.organization_id))
 ORDER BY s.next_attempt_at,s.organization_id,s.year FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO STRICT d FROM public.backoffice_finance_delegates(v.organization_id) ORDER BY actor LIMIT 1;
 UPDATE public.backoffice_prepared_finance SET lease=gen_random_uuid(),lease_until=now()+interval '10 minutes'
 WHERE organization_id=v.organization_id AND year=v.year RETURNING * INTO v;
 RETURN jsonb_build_object('organizationId',v.organization_id,'year',v.year,'lease',v.lease,
  'revision',public.backoffice_finance_revision(v.organization_id),'actor',d.actor,
  'roleId',d.role_id,'role',d.role_name,'permissions',d.permissions);
END$$;

CREATE FUNCTION public.backoffice_finance_finish(p_org text,p_year integer,p_lease uuid,p_revision text,p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE valid boolean;
BEGIN
 valid := p_payload IS NOT NULL AND jsonb_typeof(p_payload)='object'
  AND p_payload->>'organizationId'=p_org AND p_payload->>'mode'='PUBLISHED_REPORTS'
  AND public.backoffice_finance_licensed(p_org) AND public.backoffice_finance_revision(p_org)=p_revision;
 UPDATE public.backoffice_prepared_finance
 SET payload=CASE WHEN valid THEN p_payload ELSE payload END,
     source_revision=CASE WHEN valid THEN p_revision ELSE source_revision END,
     prepared_at=CASE WHEN valid THEN now() ELSE prepared_at END,
     lease=NULL,lease_until=NULL,
     next_attempt_at=CASE WHEN p_payload IS NULL THEN now()+interval '2 minutes' ELSE now() END
 WHERE organization_id=p_org AND year=p_year AND lease=p_lease AND lease_until>now();
 RETURN FOUND AND coalesce(valid,false);
END$$;

REVOKE ALL ON FUNCTION public.backoffice_finance_revision(text),public.backoffice_finance_licensed(text),
 public.backoffice_finance_delegates(text),public.backoffice_finance_view(text,text,text,boolean,integer),
 public.backoffice_finance_claim(),public.backoffice_finance_finish(text,integer,uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.backoffice_finance_view(text,text,text,boolean,integer),
 public.backoffice_finance_claim(),public.backoffice_finance_finish(text,integer,uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
