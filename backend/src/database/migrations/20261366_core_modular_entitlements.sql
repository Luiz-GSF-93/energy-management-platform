BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.platform_core_entitlements(
 organization_id text PRIMARY KEY REFERENCES public.organizations(id),license_id text NOT NULL UNIQUE REFERENCES public.licenses(id),
 core_subscription_id uuid NOT NULL UNIQUE REFERENCES public.platform_core_license_links(core_subscription_id),
 user_model text NOT NULL CHECK(user_model='concurrent'),document_period text NOT NULL CHECK(document_period='LICENSE_YEAR'),
 min_documents_per_unit integer NOT NULL CHECK(min_documents_per_unit>=20),starts_on date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.platform_core_sessions(
 organization_id text NOT NULL REFERENCES public.platform_core_entitlements(organization_id),session_id uuid NOT NULL,user_id uuid NOT NULL,
 expires_at timestamptz NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,session_id)
);
CREATE INDEX IF NOT EXISTS core_annual_document_usage ON public.documents(organization_id,created_at);
CREATE INDEX platform_core_sessions_expiry ON public.platform_core_sessions(organization_id,expires_at);
ALTER TABLE public.platform_core_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_core_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_core_entitlements,public.platform_core_sessions FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.platform_core_license_sync(uuid,jsonb) RENAME TO platform_core_license_sync_before_modular;
REVOKE ALL ON FUNCTION public.platform_core_license_sync_before_modular(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.platform_core_license_sync(p_actor uuid,p_body jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e jsonb:=p_body#>'{plan,entitlements}';result jsonb;link public.platform_core_license_links;l public.licenses;policy public.platform_core_entitlements;
BEGIN
 IF e IS NOT NULL AND (jsonb_typeof(e)<>'object' OR e-ARRAY['userModel','documentPeriod','minDocumentsPerUnit']<>'{}' OR e->>'userModel' IS DISTINCT FROM 'concurrent' OR e->>'documentPeriod' IS DISTINCT FROM 'LICENSE_YEAR' OR coalesce(e->>'minDocumentsPerUnit','')!~'^[0-9]{2,6}$' OR (e->>'minDocumentsPerUnit')::integer NOT BETWEEN 20 AND 100000 OR (p_body#>>'{plan,limits,documents}')::bigint<(p_body#>>'{plan,limits,units}')::bigint*(e->>'minDocumentsPerUnit')::bigint) THEN RAISE EXCEPTION 'Invalid modular entitlement' USING ERRCODE='22023';END IF;
 result:=public.platform_core_license_sync_before_modular(p_actor,p_body);
 IF e IS NULL THEN RETURN result;END IF;
 SELECT * INTO STRICT link FROM public.platform_core_license_links WHERE core_subscription_id=(p_body->>'coreSubscriptionId')::uuid FOR UPDATE;
 IF link.revision<>(p_body->>'revision')::integer THEN RETURN result;END IF;
 SELECT * INTO STRICT l FROM public.licenses WHERE id::text=result->>'licenseId' AND organization_id=result->>'organizationId' FOR UPDATE;
 IF l.governance_revision<>link.license_revision THEN RAISE EXCEPTION 'Owner changed license' USING ERRCODE='P3660';END IF;
 INSERT INTO public.platform_core_entitlements(organization_id,license_id,core_subscription_id,user_model,document_period,min_documents_per_unit,starts_on)
 VALUES(link.organization_id,link.license_id,link.core_subscription_id,'concurrent','LICENSE_YEAR',(e->>'minDocumentsPerUnit')::integer,link.started_on)ON CONFLICT(organization_id)DO NOTHING;
 SELECT * INTO STRICT policy FROM public.platform_core_entitlements WHERE organization_id=link.organization_id;
 IF policy.license_id<>link.license_id OR policy.core_subscription_id<>link.core_subscription_id OR policy.min_documents_per_unit<>(e->>'minDocumentsPerUnit')::integer OR policy.starts_on<>link.started_on THEN RAISE EXCEPTION 'Frozen entitlement changed' USING ERRCODE='P3660';END IF;
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION public.platform_core_license_sync(uuid,jsonb)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_core_license_sync(uuid,jsonb)TO service_role;
CREATE FUNCTION public.platform_core_document_window(p_org text)RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e public.platform_core_entitlements;b jsonb;today date:=(now()AT TIME ZONE 'America/Sao_Paulo')::date;y integer;s date;paid date;
BEGIN
 SELECT * INTO e FROM public.platform_core_entitlements WHERE organization_id=p_org;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT billing INTO b FROM public.platform_core_license_links WHERE core_subscription_id=e.core_subscription_id;paid:=(b->>'paidThrough')::date;
 y:=greatest(0,extract(year FROM today)::integer-extract(year FROM e.starts_on)::integer);s:=(e.starts_on+make_interval(years=>y))::date;
 WHILE y>0 AND(s>today OR paid IS NULL OR paid<s)LOOP y:=y-1;s:=(e.starts_on+make_interval(years=>y))::date;END LOOP;
 RETURN jsonb_build_object('starts',s,'ends',(e.starts_on+make_interval(years=>y+1))::date,'period','LICENSE_YEAR');
END$$;
ALTER FUNCTION public.organization_resource_usage(text) RENAME TO organization_resource_usage_before_modular;
REVOKE ALL ON FUNCTION public.organization_resource_usage_before_modular(text)FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.organization_resource_usage(org text)RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;w jsonb;s timestamptz;used bigint;
BEGIN
 w:=public.platform_core_document_window(org);IF w IS NULL THEN RETURN public.organization_resource_usage_before_modular(org);END IF;
 v:=jsonb_build_object('users',0,'documents',0,'units',(SELECT count(*)FROM public.consumer_units u WHERE organization_id=org AND to_jsonb(u)->>'deleted_at' IS NULL));
 s:=((w->>'starts')::date::timestamp AT TIME ZONE 'America/Sao_Paulo');
 SELECT (SELECT count(*)FROM public.documents d WHERE organization_id=org AND d.created_at>=s)
 +(SELECT coalesce(sum(quota_units),0)FROM public.eva_tariff_model_evaluations WHERE organization_id=org AND created_at>=s)
 +(SELECT coalesce(sum(units),0)FROM public.eva_closing_document_credits WHERE organization_id=org AND created_at>=s)
 +(SELECT count(*)FROM public.eva_automatic_intakes WHERE organization_id=org AND created_at>=s AND document_id IS NULL AND NOT(state='LINKING'AND note='ATOMIC_DOCUMENT_TRANSFER'))
 +(SELECT coalesce(sum(quota_units),0)FROM public.legal_audit_jobs WHERE organization_id=org AND created_at>=s)
 -(SELECT count(*)FROM public.documents d JOIN public.legal_audit_jobs j ON j.report_document_id=d.id AND j.organization_id=d.organization_id WHERE d.organization_id=org AND d.created_at>=s)INTO used;
 v:=jsonb_set(v,'{documents}',to_jsonb(used));
 RETURN jsonb_set(v,'{users}',to_jsonb((SELECT count(*)FROM public.platform_core_sessions WHERE organization_id=org AND expires_at>now())));
END$$;
REVOKE ALL ON FUNCTION public.organization_resource_usage(text),public.platform_core_document_window(text)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.organization_resource_usage(text),public.platform_core_document_window(text)TO service_role;
-- Preserve all existing capacity checks; only change named-user counting for these explicitly contracted licenses.
DO $$DECLARE d text;seam text;BEGIN
 d:=pg_get_functiondef('public.enforce_organization_capacity()'::regprocedure);seam:='used:=(public.organization_resource_usage(NEW.organization_id)->>resource)::bigint;';
 IF position(seam IN d)=0 THEN RAISE EXCEPTION 'Review current capacity guard before modular license';END IF;
 EXECUTE replace(d,seam,'IF resource=''users'' AND EXISTS(SELECT 1 FROM public.platform_core_entitlements WHERE organization_id=NEW.organization_id AND license_id=lic.id::text)THEN RETURN NEW;END IF;'||seam);
 d:=pg_get_functiondef('public.validate_license_user_limit()'::regprocedure);seam:='IF (SELECT count(*) FROM public.organization_members WHERE organization_id=NEW.organization_id AND status=''active'')>NEW.max_users THEN';
 IF position(seam IN d)=0 THEN RAISE EXCEPTION 'Review current license user guard before modular license';END IF;
 EXECUTE replace(d,seam,'IF NOT EXISTS(SELECT 1 FROM public.platform_core_entitlements WHERE organization_id=NEW.organization_id AND license_id=NEW.id::text)AND (SELECT count(*)FROM public.organization_members WHERE organization_id=NEW.organization_id AND status=''active'')>NEW.max_users THEN');
END$$;
CREATE FUNCTION public.platform_core_session(p_org text,p_user uuid,p_session uuid,p_action text)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e public.platform_core_entitlements;l public.licenses;used integer;own public.platform_core_sessions;
BEGIN
 IF p_org IS NULL OR p_user IS NULL OR p_session IS NULL OR p_action IS NULL OR p_action NOT IN('acquire','release')THEN RAISE EXCEPTION 'Invalid session scope' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.organization_members WHERE organization_id=p_org AND user_id::text=p_user::text AND status='active')THEN RAISE EXCEPTION 'Membership required' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM public.platform_core_entitlements WHERE organization_id=p_org;IF NOT FOUND THEN RETURN jsonb_build_object('managed',false);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org,315));
 DELETE FROM public.platform_core_sessions WHERE organization_id=p_org AND expires_at<=now();
 SELECT * INTO own FROM public.platform_core_sessions WHERE organization_id=p_org AND session_id=p_session FOR UPDATE;
 IF own.user_id IS NOT NULL AND own.user_id<>p_user THEN RAISE EXCEPTION 'Session identity mismatch' USING ERRCODE='42501';END IF;
 IF p_action='release'THEN DELETE FROM public.platform_core_sessions WHERE organization_id=p_org AND session_id=p_session AND user_id=p_user;RETURN jsonb_build_object('managed',true,'released',true);END IF;
 SELECT * INTO STRICT l FROM public.licenses WHERE id=e.license_id AND organization_id=p_org AND active AND lower(status)='active'AND start_date<=CURRENT_DATE AND(end_date IS NULL OR end_date>=CURRENT_DATE)FOR SHARE;
 IF (public.platform_core_billing_state((SELECT billing FROM public.platform_core_license_links WHERE core_subscription_id=e.core_subscription_id),(now()AT TIME ZONE 'America/Sao_Paulo')::date)->>'blocked')::boolean THEN RAISE EXCEPTION 'Subscription unavailable' USING ERRCODE='42501';END IF;
 SELECT count(*)INTO used FROM public.platform_core_sessions WHERE organization_id=p_org;
 IF own.session_id IS NULL AND used>=l.max_users THEN RETURN jsonb_build_object('managed',true,'allowed',false,'limit',l.max_users,'used',used);END IF;
 INSERT INTO public.platform_core_sessions(organization_id,session_id,user_id,expires_at)VALUES(p_org,p_session,p_user,now()+interval '2 minutes')ON CONFLICT(organization_id,session_id)DO UPDATE SET expires_at=EXCLUDED.expires_at,updated_at=now();
 RETURN jsonb_build_object('managed',true,'allowed',true,'limit',l.max_users,'used',used+CASE WHEN own.session_id IS NULL THEN 1 ELSE 0 END);
END$$;
REVOKE ALL ON FUNCTION public.platform_core_session(text,uuid,uuid,text)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_core_session(text,uuid,uuid,text)TO service_role;
ALTER FUNCTION public.platform_core_subscription_access(text,uuid)RENAME TO platform_core_subscription_access_before_modular;
REVOKE ALL ON FUNCTION public.platform_core_subscription_access_before_modular(text,uuid)FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.platform_core_subscription_access(p_org text,p_user uuid)RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;e public.platform_core_entitlements;BEGIN
 v:=public.platform_core_subscription_access_before_modular(p_org,p_user);SELECT * INTO e FROM public.platform_core_entitlements WHERE organization_id=p_org;IF NOT FOUND THEN RETURN v;END IF;
 RETURN v||jsonb_build_object('entitlements',jsonb_build_object('userModel',e.user_model,'documentPeriod',e.document_period,'minDocumentsPerUnit',e.min_documents_per_unit),'documentWindow',public.platform_core_document_window(p_org));END$$;
REVOKE ALL ON FUNCTION public.platform_core_subscription_access(text,uuid)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_core_subscription_access(text,uuid)TO service_role;
CREATE FUNCTION public.platform_core_entitlement_summary(p_org text)RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('userModel',user_model,'documentPeriod',document_period,'minDocumentsPerUnit',min_documents_per_unit,'window',public.platform_core_document_window(p_org))FROM public.platform_core_entitlements WHERE organization_id=p_org;
$$;
REVOKE ALL ON FUNCTION public.platform_core_entitlement_summary(text)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_core_entitlement_summary(text)TO service_role;
ALTER FUNCTION public.platform_core_license_status(uuid,uuid[])RENAME TO platform_core_license_status_before_modular;
REVOKE ALL ON FUNCTION public.platform_core_license_status_before_modular(uuid,uuid[])FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.platform_core_license_status(p_actor uuid,p_ids uuid[])RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rows jsonb;BEGIN
 rows:=public.platform_core_license_status_before_modular(p_actor,p_ids);
 RETURN(SELECT coalesce(jsonb_agg(item||CASE WHEN e.organization_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('concurrentUsers',(SELECT count(*)FROM public.platform_core_sessions WHERE organization_id=e.organization_id AND expires_at>now()),'concurrentLimit',(SELECT max_users FROM public.licenses WHERE id=e.license_id))END),'[]'::jsonb)FROM jsonb_array_elements(rows)item LEFT JOIN public.platform_core_entitlements e ON e.organization_id=item->>'organizationId');END$$;
REVOKE ALL ON FUNCTION public.platform_core_license_status(uuid,uuid[])FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_core_license_status(uuid,uuid[])TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
