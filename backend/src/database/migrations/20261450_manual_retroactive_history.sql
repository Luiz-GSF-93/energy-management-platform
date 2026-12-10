BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE public.manual_retroactive_history (
  id uuid PRIMARY KEY,
  organization_id text NOT NULL REFERENCES public.organizations(id),
  customer_id text NOT NULL REFERENCES public.customers(id),
  unit_id text NOT NULL REFERENCES public.consumer_units(id),
  month text NOT NULL CHECK(month ~ '^(2024|2025)-(0[1-9]|1[0-2])$'),
  version integer NOT NULL CHECK(version > 0),
  state text NOT NULL CHECK(state IN ('REVIEW','RETURNED','PUBLISHED')),
  input jsonb NOT NULL,
  result jsonb NOT NULL,
  source_reference text NOT NULL CHECK(length(trim(source_reference)) BETWEEN 5 AND 1000),
  justification text NOT NULL CHECK(length(trim(justification)) BETWEEN 20 AND 1000),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text,
  CHECK(state='REVIEW' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_note IS NOT NULL)),
  UNIQUE(organization_id,unit_id,month,version)
);
CREATE UNIQUE INDEX manual_history_open_version ON public.manual_retroactive_history(organization_id,unit_id,month) WHERE state IN ('REVIEW','PUBLISHED');
CREATE INDEX manual_history_portal_lookup ON public.manual_retroactive_history(organization_id,customer_id,unit_id,month) WHERE state='PUBLISHED';
ALTER TABLE public.manual_retroactive_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.manual_retroactive_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.manual_retroactive_history TO service_role;

CREATE FUNCTION public.manual_history_write(
  p_org text,p_actor text,p_role text,p_id uuid,p_action text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_role text;
  v_row public.manual_retroactive_history;
  v_unit text;
  v_customer text;
  v_month text;
  v_version int;
BEGIN
  IF p_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>40000
     OR p_action IS NULL OR p_action NOT IN ('submit','publish','return') THEN
    RAISE EXCEPTION 'Invalid manual history request' USING ERRCODE='22023';
  END IF;
  SELECT r.name INTO STRICT v_role FROM public.organization_members m
    JOIN public.roles r ON r.id=m.role_id AND r.organization_id=m.organization_id AND r.scope='organization'
    WHERE m.organization_id=p_org AND m.user_id::text=p_actor AND m.role_id::text=p_role AND upper(m.status)='ACTIVE'
      AND m.affiliation_type='internal' AND m.exclusive_customer_id IS NULL
    FOR SHARE OF m,r;
  IF v_role NOT IN ('admin_org','gestor','operacional') OR (p_action<>'submit' AND v_role NOT IN ('admin_org','gestor')) THEN
    RAISE EXCEPTION 'Internal approval required' USING ERRCODE='42501';
  END IF;

  IF p_action='submit' THEN
    v_unit:=p_payload->>'unitId';
    v_month:=p_payload->>'month';
    SELECT u.customer_id INTO v_customer FROM public.consumer_units u JOIN public.customers c
      ON c.id=u.customer_id AND c.organization_id=u.organization_id AND c.status='ACTIVE' AND c.deleted_at IS NULL
      WHERE u.id=v_unit AND u.organization_id=p_org AND u.status='ACTIVE' FOR SHARE OF u,c;
    IF v_customer IS NULL THEN RAISE EXCEPTION 'Unit unavailable' USING ERRCODE='42501'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('manual-history:'||p_org||':'||v_unit||':'||v_month,0));
    SELECT * INTO v_row FROM public.manual_retroactive_history WHERE id=p_id;
    IF FOUND THEN
      IF v_row.organization_id<>p_org OR v_row.unit_id<>v_unit OR v_row.month<>v_month OR v_row.created_by<>p_actor
        OR v_row.input IS DISTINCT FROM p_payload->'input' OR v_row.source_reference IS DISTINCT FROM p_payload->>'sourceReference'
        OR v_row.justification IS DISTINCT FROM p_payload->>'justification'
        OR (v_row.result->'tariff'->>'id') IS DISTINCT FROM p_payload->'result'->'tariff'->>'id' THEN
        RAISE EXCEPTION 'Request reused' USING ERRCODE='40001';
      END IF;
      RETURN to_jsonb(v_row);
    END IF;
    SELECT coalesce(max(h.version),0)+1 INTO v_version FROM public.manual_retroactive_history h
      WHERE h.organization_id=p_org AND h.unit_id=v_unit AND h.month=v_month;
    INSERT INTO public.manual_retroactive_history(id,organization_id,customer_id,unit_id,month,version,state,input,result,source_reference,justification,created_by)
      VALUES(p_id,p_org,v_customer,v_unit,v_month,v_version,'REVIEW',p_payload->'input',p_payload->'result',
        p_payload->>'sourceReference',p_payload->>'justification',p_actor) RETURNING * INTO v_row;
  ELSE
    SELECT * INTO v_row FROM public.manual_retroactive_history WHERE id=p_id AND organization_id=p_org FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.consumer_units u JOIN public.customers c
        ON c.id=u.customer_id AND c.organization_id=u.organization_id AND c.status='ACTIVE' AND c.deleted_at IS NULL
        WHERE u.id=v_row.unit_id AND u.organization_id=p_org AND u.customer_id=v_row.customer_id AND u.status='ACTIVE') THEN
      RAISE EXCEPTION 'Record unavailable' USING ERRCODE='42501';
    END IF;
    IF v_row.state=(CASE p_action WHEN 'publish' THEN 'PUBLISHED' ELSE 'RETURNED' END)
       AND v_row.reviewed_by=p_actor AND v_row.review_note=p_payload->>'reason' THEN RETURN to_jsonb(v_row); END IF;
    IF v_row.state<>'REVIEW' OR length(trim(coalesce(p_payload->>'reason',''))) NOT BETWEEN 20 AND 1000 THEN
      RAISE EXCEPTION 'Decision invalid or already registered' USING ERRCODE='40001';
    END IF;
    IF p_action='publish' AND (p_payload->'confirmed' IS DISTINCT FROM 'true'::jsonb OR
      (v_row.result->>'acr' IS NULL AND p_payload->'confirmMissingSavings' IS DISTINCT FROM 'true'::jsonb)) THEN
      RAISE EXCEPTION 'Confirmation required' USING ERRCODE='22023';
    END IF;
    UPDATE public.manual_retroactive_history SET state=CASE p_action WHEN 'publish' THEN 'PUBLISHED' ELSE 'RETURNED' END,
      reviewed_by=p_actor,reviewed_at=clock_timestamp(),review_note=p_payload->>'reason' WHERE id=v_row.id RETURNING * INTO v_row;
  END IF;
  RETURN to_jsonb(v_row);
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION public.manual_history_write(text,text,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.manual_history_write(text,text,text,uuid,text,jsonb) TO service_role;
COMMIT;
