BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.platform_core_session_customers(
 organization_id text NOT NULL,session_id uuid NOT NULL,customer_id text NOT NULL,expires_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,session_id,customer_id),FOREIGN KEY(organization_id,session_id)REFERENCES public.platform_core_sessions(organization_id,session_id)ON DELETE CASCADE
);
CREATE INDEX core_session_customer_expiry ON public.platform_core_session_customers(organization_id,customer_id,expires_at);
ALTER TABLE public.platform_core_session_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_core_session_customers FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.platform_core_session(text,uuid,uuid,text)RENAME TO platform_core_session_before_portal;
REVOKE ALL ON FUNCTION public.platform_core_session_before_portal(text,uuid,uuid,text)FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.platform_core_session(p_org text,p_user uuid,p_session uuid,p_action text,p_customer text DEFAULT NULL)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m record;cap integer;used integer;prior boolean;result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.platform_core_entitlements WHERE organization_id=p_org)OR p_action='release'THEN RETURN public.platform_core_session_before_portal(p_org,p_user,p_session,p_action);END IF;
 IF NOT EXISTS(SELECT 1 FROM public.organization_members WHERE organization_id=p_org AND user_id::text=p_user::text AND status='active')THEN RAISE EXCEPTION 'Membership required' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org,315));
 DELETE FROM public.platform_core_session_customers WHERE organization_id=p_org AND expires_at<=now();
 SELECT om.*,r.name AS role_name INTO STRICT m FROM public.organization_members om JOIN public.roles r ON r.id=om.role_id AND r.organization_id=om.organization_id AND r.scope='organization'WHERE om.organization_id=p_org AND om.user_id::text=p_user::text AND om.status='active';
 IF m.role_name='consulta'AND m.affiliation_type='external'THEN p_customer:=coalesce(p_customer,m.exclusive_customer_id);END IF;
 IF p_customer IS NOT NULL THEN
  IF m.role_name<>'consulta'OR m.affiliation_type IS DISTINCT FROM 'external'OR NOT EXISTS(SELECT 1 FROM public.customers WHERE organization_id=p_org AND id=p_customer AND status='ACTIVE'AND deleted_at IS NULL)OR(m.exclusive_customer_id IS DISTINCT FROM p_customer AND NOT EXISTS(SELECT 1 FROM public.portal_customer_access WHERE organization_id=p_org AND user_id=p_user AND customer_id=p_customer AND active))THEN RAISE EXCEPTION 'Portal customer scope unavailable' USING ERRCODE='42501';END IF;
  SELECT max_users INTO cap FROM public.client_portal_licenses WHERE organization_id=p_org AND customer_id=p_customer AND status='ACTIVE'AND starts<=CURRENT_DATE AND ends>=CURRENT_DATE FOR SHARE;
  IF cap IS NULL THEN RAISE EXCEPTION 'Client portal license required' USING ERRCODE='42501';END IF;
  SELECT EXISTS(SELECT 1 FROM public.platform_core_session_customers c JOIN public.platform_core_sessions s USING(organization_id,session_id)WHERE c.organization_id=p_org AND c.session_id=p_session AND c.customer_id=p_customer AND c.expires_at>now()AND s.expires_at>now())INTO prior;
  SELECT count(*)INTO used FROM public.platform_core_session_customers c JOIN public.platform_core_sessions s USING(organization_id,session_id)WHERE c.organization_id=p_org AND c.customer_id=p_customer AND c.expires_at>now()AND s.expires_at>now();
  IF NOT prior AND used>=cap THEN RETURN jsonb_build_object('managed',true,'allowed',false,'limit',cap,'used',used,'scope','customer');END IF;
 END IF;
 result:=public.platform_core_session_before_portal(p_org,p_user,p_session,p_action);
 IF result->>'allowed'='true'AND p_customer IS NOT NULL THEN
  INSERT INTO public.platform_core_session_customers VALUES(p_org,p_session,p_customer,now()+interval '2 minutes')ON CONFLICT(organization_id,session_id,customer_id)DO UPDATE SET expires_at=EXCLUDED.expires_at;
 END IF;
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION public.platform_core_session(text,uuid,uuid,text,text)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_core_session(text,uuid,uuid,text,text)TO service_role;
ALTER FUNCTION public.client_capacity(text)RENAME TO client_capacity_before_concurrent;
REVOKE ALL ON FUNCTION public.client_capacity_before_concurrent(text)FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.client_capacity(org text)RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;used bigint;BEGIN v:=public.client_capacity_before_concurrent(org);IF NOT EXISTS(SELECT 1 FROM public.platform_core_entitlements WHERE organization_id=org)THEN RETURN v;END IF;
 SELECT count(*)INTO used FROM public.platform_core_sessions WHERE organization_id=org AND expires_at>now();
 RETURN v||jsonb_build_object('userModel','concurrent','used',used,'available',greatest(0,(v->>'contracted')::bigint-used));END$$;
REVOKE ALL ON FUNCTION public.client_capacity(text)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.client_capacity(text)TO service_role;
ALTER FUNCTION public.portal_grant_user_count(text,text,uuid)RENAME TO portal_grant_user_count_before_concurrent;
REVOKE ALL ON FUNCTION public.portal_grant_user_count_before_concurrent(text,text,uuid)FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.portal_grant_user_count(org text,customer text,except_user uuid DEFAULT NULL)RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM public.platform_core_entitlements WHERE organization_id=org)THEN(SELECT count(*)FROM public.platform_core_session_customers c JOIN public.platform_core_sessions s USING(organization_id,session_id)WHERE c.organization_id=org AND c.customer_id=customer AND c.expires_at>now()AND s.expires_at>now()AND(except_user IS NULL OR s.user_id<>except_user))ELSE public.portal_grant_user_count_before_concurrent(org,customer,except_user)END;
$$;
REVOKE ALL ON FUNCTION public.portal_grant_user_count(text,text,uuid)FROM PUBLIC,anon,authenticated,service_role;
DO $$DECLARE d text;seam text;BEGIN
 d:=pg_get_functiondef('public.enforce_client_portal_resource_capacity()'::regprocedure);seam:='IF used>=cap THEN';IF position(seam IN d)=0 THEN RAISE EXCEPTION 'Review Portal resource guard';END IF;
 EXECUTE replace(d,seam,'IF used>=cap AND NOT(TG_TABLE_NAME=''organization_members''AND EXISTS(SELECT 1 FROM public.platform_core_entitlements WHERE organization_id=NEW.organization_id))THEN');
 d:=pg_get_functiondef('public.manage_portal_customer_access(text,text,boolean,text,jsonb)'::regprocedure);seam:='IF used>=license.max_users THEN';IF position(seam IN d)=0 THEN RAISE EXCEPTION 'Review Portal access guard';END IF;
 EXECUTE replace(d,seam,'IF used>=license.max_users AND NOT EXISTS(SELECT 1 FROM public.platform_core_entitlements WHERE organization_id=p_org)THEN');
END$$;
NOTIFY pgrst,'reload schema';
COMMIT;
