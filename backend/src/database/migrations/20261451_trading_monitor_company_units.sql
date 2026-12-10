BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.trading_client_monitor_live(p_id uuid)
RETURNS public.trading_client_monitors LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  m public.trading_client_monitors;
  round_data jsonb;
  unit_ids jsonb;
BEGIN
  SELECT * INTO m FROM public.trading_client_monitors WHERE id=p_id;
  IF m.id IS NULL OR m.revoked_at IS NOT NULL OR m.expires_at<=now()
      OR NOT public.trading_quote_is_live(m.organization_id,m.opportunity_id) THEN
    RAISE EXCEPTION 'Monitor unavailable' USING ERRCODE='42501';
  END IF;
  SELECT o.data INTO round_data FROM public.trading_records o JOIN public.customers c
    ON c.organization_id=o.organization_id AND c.id=o.data->>'customerId'
    WHERE o.organization_id=m.organization_id AND o.id=m.opportunity_id AND o.kind='opportunity'
      AND c.id=m.customer_id AND c.deleted_at IS NULL AND c.status='ACTIVE' AND lower(c.contact_email)=m.email;
  IF NOT FOUND THEN RAISE EXCEPTION 'Monitor unavailable' USING ERRCODE='42501'; END IF;
  unit_ids:=CASE WHEN round_data->>'supplyVersion'='3' THEN round_data->'unitIds'
    ELSE jsonb_build_array(round_data->>'unitId') END;
  IF jsonb_typeof(unit_ids) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid unit scope' USING ERRCODE='42501';
  END IF;
  IF jsonb_array_length(unit_ids) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(unit_ids) AS selected(id)
    WHERE NOT EXISTS(SELECT 1 FROM public.consumer_units u WHERE u.organization_id=m.organization_id
      AND u.customer_id=m.customer_id AND u.id=selected.id AND u.status='ACTIVE')
  ) THEN
    RAISE EXCEPTION 'Unit unavailable for the client' USING ERRCODE='42501';
  END IF;
  RETURN m;
END;
$$;
REVOKE ALL ON FUNCTION public.trading_client_monitor_live(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
