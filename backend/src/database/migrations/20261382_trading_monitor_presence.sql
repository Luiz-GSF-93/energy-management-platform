BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.trading_client_monitors ADD COLUMN IF NOT EXISTS link_opened_at timestamptz,
 ADD COLUMN IF NOT EXISTS first_viewed_at timestamptz, ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
DO $guard$ BEGIN
 IF to_regprocedure('public.trading_client_monitor_before_presence(text,text,text,text,jsonb)') IS NULL THEN
  IF obj_description(to_regprocedure('public.trading_client_monitor(text,text,text,text,jsonb)'),'pg_proc') IS DISTINCT FROM 'trading:20261327:v1' THEN RAISE EXCEPTION 'Review monitor version';END IF;
  ALTER FUNCTION public.trading_client_monitor(text,text,text,text,jsonb) RENAME TO trading_client_monitor_before_presence;
  ALTER FUNCTION public.trading_client_monitor_auth(text,text,text,text) RENAME TO trading_client_monitor_auth_before_presence;
 END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.trading_client_monitor(p_org text,p_actor text,p_session text,p_action text,p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 -- Delegate every access, scope, expiry, OTP and mutation check to the existing implementation.
 result:=public.trading_client_monitor_before_presence(p_org,p_actor,p_session,p_action,p_body);
 IF p_action='VIEW' THEN
  UPDATE public.trading_client_monitors SET first_viewed_at=coalesce(first_viewed_at,clock_timestamp()),last_seen_at=clock_timestamp()
  WHERE session_hash=p_session AND session_expires_at>clock_timestamp() AND revoked_at IS NULL AND expires_at>clock_timestamp();
 ELSIF p_action='LIST' THEN
  SELECT coalesce(jsonb_agg(entry ORDER BY created DESC),'[]'::jsonb) INTO result FROM (
   SELECT m.created_at created,jsonb_build_object('id',m.id,'email',m.email,'expires_at',m.expires_at,'revoked_at',m.revoked_at,
    'state',m.state,'diagnostic',m.diagnostic,'created_at',m.created_at,'linkOpenedAt',m.link_opened_at,'firstViewedAt',m.first_viewed_at,
    'lastSeenAt',m.last_seen_at,'serverNow',clock_timestamp(),'presence',CASE
     WHEN m.revoked_at IS NOT NULL OR m.expires_at<=clock_timestamp() OR NOT public.trading_quote_is_live(m.organization_id,m.opportunity_id) THEN 'OFFLINE'
     WHEN m.last_seen_at IS NULL THEN 'NOT_SEEN'
     WHEN m.last_seen_at>clock_timestamp()-interval '90 seconds' AND m.session_expires_at>clock_timestamp() THEN 'ONLINE' ELSE 'OFFLINE' END) entry
   FROM public.trading_client_monitors m WHERE m.organization_id=p_org AND m.id IN(SELECT (v->>'id')::uuid FROM jsonb_array_elements(result) v)
  ) allowed;
 END IF;
 RETURN result;
END$$;
CREATE OR REPLACE FUNCTION public.trading_client_monitor_auth(p_token text,p_action text,p_otp text,p_session text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb; monitor_id uuid;
BEGIN
 IF p_action='OPEN' THEN
  IF p_token IS NULL OR p_token!~'^[a-f0-9]{64}$' OR p_otp IS NOT NULL OR p_session IS NOT NULL THEN RAISE EXCEPTION 'Invalid opening context' USING ERRCODE='42501';END IF;
  SELECT id INTO monitor_id FROM public.trading_client_monitors WHERE token_hash=p_token;
  PERFORM public.trading_client_monitor_live(monitor_id);
  UPDATE public.trading_client_monitors SET link_opened_at=coalesce(link_opened_at,clock_timestamp()) WHERE id=monitor_id AND link_opened_at IS NULL;
  RETURN jsonb_build_object('opened',true);
 END IF;
 result:=public.trading_client_monitor_auth_before_presence(p_token,p_action,p_otp,p_session);
 IF p_action='CHALLENGE' AND result->'allowed'='true'::jsonb THEN
  UPDATE public.trading_client_monitors SET link_opened_at=coalesce(link_opened_at,clock_timestamp()) WHERE id=(result->>'id')::uuid;
 END IF;
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION public.trading_client_monitor_before_presence(text,text,text,text,jsonb),public.trading_client_monitor_auth_before_presence(text,text,text,text),
 public.trading_client_monitor(text,text,text,text,jsonb),public.trading_client_monitor_auth(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trading_client_monitor(text,text,text,text,jsonb),public.trading_client_monitor_auth(text,text,text,text) TO service_role;
COMMENT ON FUNCTION public.trading_client_monitor(text,text,text,text,jsonb) IS 'trading:20261327:v1';
COMMENT ON FUNCTION public.trading_client_monitor_auth(text,text,text,text) IS 'trading:20261382:v1';
NOTIFY pgrst,'reload schema';
COMMIT;
