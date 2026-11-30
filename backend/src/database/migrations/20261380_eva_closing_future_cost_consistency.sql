BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';
-- Future monthly costs cannot contribute to a closing or its prior-cost estimate.
-- Preserve every relevant row, shared source, tenant check and approval safeguard.
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.eva_closing_sources_match(jsonb,jsonb,text,text)')
  AND provolatile='i' AND NOT prosecdef AND md5(regexp_replace(prosrc,'[[:space:]]','','g'))='367ca11a29694438f475143ec9c0ef57')
 THEN RAISE EXCEPTION 'Review closing source comparison baseline';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.eva_closing_sources_match(p_saved jsonb,p_current jsonb,p_scope text,p_unit text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE saved_unit jsonb;current_unit jsonb;snapshot jsonb;costs jsonb;closing_month text;org text;customer text;side integer;
BEGIN
 IF jsonb_typeof(p_saved) IS DISTINCT FROM 'object' OR jsonb_typeof(p_current) IS DISTINCT FROM 'object' THEN RETURN false;END IF;
 closing_month:=p_saved#>>'{financial,month}';org:=p_saved#>>'{financial,organizationId}';customer:=p_saved#>>'{financial,customerId}';
 IF closing_month ~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$' AND nullif(org,'') IS NOT NULL AND nullif(customer,'') IS NOT NULL
  AND (p_saved->'financial')-'tables'=(p_current->'financial')-'tables'
  AND p_saved#>>'{financial,formatVersion}'='financial-sources-1.0'
  AND jsonb_typeof(p_saved#>'{financial,tables,calculation_monthly_costs}')='array'
  AND jsonb_typeof(p_current#>'{financial,tables,calculation_monthly_costs}')='array'
  AND jsonb_typeof(p_saved#>'{financial,tables,consumer_units}')='array'
  AND jsonb_typeof(p_current#>'{financial,tables,consumer_units}')='array' THEN
  FOR side IN 1..2 LOOP
   snapshot:=CASE side WHEN 1 THEN p_saved ELSE p_current END;
   SELECT coalesce(jsonb_agg(entry ORDER BY ordinal),'[]') INTO costs
   FROM jsonb_array_elements(snapshot#>'{financial,tables,calculation_monthly_costs}') WITH ORDINALITY AS items(entry,ordinal)
   WHERE NOT coalesce(jsonb_typeof(entry)='object'
    AND entry->>'month' ~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$' AND entry->>'month'>closing_month
    AND entry->>'organization_id'=org
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot#>'{financial,tables,consumer_units}')u
     WHERE u->>'id'=entry->>'consumer_unit_id' AND u->>'organization_id'=org AND u->>'customer_id'=customer),false);
   snapshot:=jsonb_set(snapshot,'{financial,tables,calculation_monthly_costs}',costs);
   IF side=1 THEN p_saved:=snapshot;ELSE p_current:=snapshot;END IF;
  END LOOP;
 END IF;
 IF p_scope='CUSTOMER' THEN RETURN p_saved=p_current;END IF;
 IF p_scope IS DISTINCT FROM 'UNIT' OR nullif(btrim(p_unit),'') IS NULL THEN RETURN false;END IF;
 IF jsonb_typeof(p_saved->'commercial') IS DISTINCT FROM 'array' OR jsonb_typeof(p_current->'commercial') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
 IF (p_saved-'commercial') IS DISTINCT FROM (p_current-'commercial') THEN RETURN false;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements((p_saved->'commercial')||(p_current->'commercial')) entry WHERE jsonb_typeof(entry) IS DISTINCT FROM 'object' OR jsonb_typeof(entry->'consumer_unit_id') IS DISTINCT FROM 'string' OR nullif(btrim(entry->>'consumer_unit_id'),'') IS NULL) THEN RETURN false;END IF;
 SELECT coalesce(jsonb_agg(entry ORDER BY entry->>'id'),'[]') INTO saved_unit FROM jsonb_array_elements(p_saved->'commercial') entry WHERE entry->>'consumer_unit_id'=p_unit;
 SELECT coalesce(jsonb_agg(entry ORDER BY entry->>'id'),'[]') INTO current_unit FROM jsonb_array_elements(p_current->'commercial') entry WHERE entry->>'consumer_unit_id'=p_unit;
 IF jsonb_array_length(saved_unit)>1 OR jsonb_array_length(current_unit)>1 THEN RETURN false;END IF;
 RETURN saved_unit=current_unit;
END$$;
-- CREATE OR REPLACE preserves the existing private ACL and invoker privileges.
NOTIFY pgrst,'reload schema';
COMMIT;
