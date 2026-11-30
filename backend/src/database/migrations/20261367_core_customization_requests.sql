BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.platform_core_customizations(
 event_id uuid PRIMARY KEY,core_request_id uuid NOT NULL,body_hash text NOT NULL,body jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_core_customizations_request ON public.platform_core_customizations(core_request_id,created_at DESC);
ALTER TABLE public.platform_core_customizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_core_customizations FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION public.platform_sales_core_bridge(uuid,text,jsonb)RENAME TO platform_sales_core_bridge_before_customization;
REVOKE ALL ON FUNCTION public.platform_sales_core_bridge_before_customization(uuid,text,jsonb)FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.platform_sales_core_bridge(p_actor uuid,p_action text,p_body jsonb)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE h text;prior public.platform_core_customizations;result jsonb;
BEGIN
 IF p_action IS NULL THEN RAISE EXCEPTION 'Action required' USING ERRCODE='22023';END IF;
 IF p_action='customizations'THEN PERFORM public.platform_team_owner(p_actor);RETURN jsonb_build_object('rows',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]')FROM(SELECT event_id,core_request_id,body,created_at FROM public.platform_core_customizations ORDER BY created_at DESC LIMIT 100)q));END IF;
 IF p_action<>'customization'THEN RETURN public.platform_sales_core_bridge_before_customization(p_actor,p_action,p_body);END IF;
 IF p_body IS NULL OR p_actor IS NOT NULL OR jsonb_typeof(p_body)<>'object'OR octet_length(p_body::text)>16384 OR p_body-ARRAY['eventId','coreRequestId','customer','needs']<>'{}'OR p_body->>'eventId' IS NULL OR p_body->>'coreRequestId' IS NULL OR jsonb_typeof(p_body->'customer')<>'object'OR jsonb_typeof(p_body->'needs')<>'object'THEN RAISE EXCEPTION 'Invalid customization' USING ERRCODE='22023';END IF;
 IF NOT(coalesce((p_body#>>'{needs,customization,label}')::boolean,false)OR coalesce((p_body#>>'{needs,customization,url}')::boolean,false)OR coalesce((p_body#>>'{needs,customization,erp}')::boolean,false))THEN RAISE EXCEPTION 'Customization required' USING ERRCODE='22023';END IF;
 h:=encode(sha256(convert_to(p_body::text,'UTF8')),'hex');PERFORM pg_advisory_xact_lock(hashtextextended('core-customization:'||(p_body->>'eventId'),0));
 SELECT * INTO prior FROM public.platform_core_customizations WHERE event_id=(p_body->>'eventId')::uuid;
 IF FOUND THEN IF prior.body_hash<>h THEN RAISE EXCEPTION 'Changed customization replay' USING ERRCODE='P3650';END IF;RETURN jsonb_build_object('receipt',prior.event_id,'received',true);END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('core-customization-daily',0));
 IF(SELECT count(*)FROM public.platform_core_customizations WHERE created_at>now()-interval '1 day')>=1000 THEN RAISE EXCEPTION 'Daily customization review limit' USING ERRCODE='P3650';END IF;
 INSERT INTO public.platform_core_customizations VALUES((p_body->>'eventId')::uuid,(p_body->>'coreRequestId')::uuid,h,p_body,now());
 RETURN jsonb_build_object('receipt',p_body->>'eventId','received',true);
END$$;
REVOKE ALL ON FUNCTION public.platform_sales_core_bridge(uuid,text,jsonb)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_sales_core_bridge(uuid,text,jsonb)TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
