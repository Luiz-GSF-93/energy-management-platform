BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
-- Align approval with the already established per-unit fee calculation.
-- Tenant, source, hash, human approval and publication gates remain unchanged.
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.eva_unit_fee_requires_consolidation(jsonb,text,text,text)')
  AND provolatile='i' AND NOT prosecdef
  AND md5(regexp_replace(prosrc,'[[:space:]]','','g'))='02bee46a8bd360f4e02e5f4e20fae171')
 THEN RAISE EXCEPTION 'Review unit fee approval baseline'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.eva_unit_fee_requires_consolidation(p_snapshot jsonb,p_org text,p_customer text,p_month text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $fn$
DECLARE c jsonb; a jsonb; candidates jsonb; first_day date; last_day date;
BEGIN
 IF p_org IS NULL OR p_customer IS NULL OR p_month IS NULL OR p_month !~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$' OR jsonb_typeof(p_snapshot#>'{financial,tables,management_contracts}') IS DISTINCT FROM 'array' THEN RETURN true; END IF;
 first_day:=(p_month||'-01')::date;last_day:=(first_day+interval '1 month - 1 day')::date;
 FOR c IN SELECT value FROM jsonb_array_elements(p_snapshot#>'{financial,tables,management_contracts}') LOOP
  IF coalesce(nullif(c->>'savings_percentage',''),'0')::numeric<=0 THEN CONTINUE; END IF;
  IF c->>'status' IS NULL THEN RETURN true; END IF;
  IF c->>'status'<>'ACTIVE' THEN CONTINUE; END IF;
  IF c->>'start_date' IS NULL THEN RETURN true; END IF;
  IF (c->>'start_date')::date>last_day OR coalesce(nullif(c->>'end_date','')::date,'9999-12-31'::date)<first_day THEN CONTINUE; END IF;
  IF c->>'organization_id' IS DISTINCT FROM p_org OR c->>'customer_id' IS DISTINCT FROM p_customer OR nullif(c->>'id','') IS NULL OR jsonb_typeof(p_snapshot#>'{financial,tables,management_fee_allocations}') IS DISTINCT FROM 'array' THEN RETURN true; END IF;
  SELECT jsonb_agg(value ORDER BY (value->>'version')::integer DESC) INTO candidates
   FROM jsonb_array_elements(p_snapshot#>'{financial,tables,management_fee_allocations}')
   WHERE value->>'contract_id'=c->>'id' AND value->>'organization_id'=p_org AND value->>'customer_id'=p_customer AND value->>'month'=p_month;
  a:=candidates->0;
  -- A unique full-month hybrid contract defaults to per-unit fees only when
  -- there is no monthly exception. Explicit consolidated rules stay binding.
  IF a IS NULL AND c->>'remuneration_model'='HYBRID'
   AND (c->>'start_date')::date<=first_day
   AND coalesce(nullif(c->>'end_date','')::date,'9999-12-31'::date)>=last_day THEN
   IF (SELECT count(*) FROM jsonb_array_elements(p_snapshot#>'{financial,tables,management_contracts}') other
    WHERE other->>'status'='ACTIVE'
     AND coalesce(other->>'start_date','')<=to_char(last_day,'YYYY-MM-DD')
     AND coalesce(nullif(other->>'end_date',''),'9999-12-31')>=to_char(first_day,'YYYY-MM-DD'))=1 THEN CONTINUE; END IF;
   RETURN true;
  END IF;
  IF a IS NULL OR nullif(btrim(a->>'source'),'') IS NULL OR a->>'fixed_fee_basis' IS DISTINCT FROM 'PER_UNIT' OR a->>'variable_fee_basis' IS DISTINCT FROM 'PER_UNIT' OR a->'allocations' IS DISTINCT FROM '[]'::jsonb OR coalesce((a->>'version')::integer,0)<1 OR (SELECT count(*) FROM jsonb_array_elements(candidates) x WHERE x->>'version'=a->>'version')<>1 THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $fn$;
-- Replacement preserves the existing private ACL and invoker privileges.
NOTIFY pgrst,'reload schema';
COMMIT;
