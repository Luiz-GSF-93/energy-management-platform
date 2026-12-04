BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';
DO $guard$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.eva_closing_sources_match(jsonb,jsonb,text,text)')
  AND provolatile='i' AND NOT prosecdef AND md5(regexp_replace(prosrc,'[[:space:]]','','g'))='71ba48f002ec2ed013f5d5ca4d1a311a')
 THEN RAISE EXCEPTION 'Review closing source comparison baseline';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.eva_closing_sources_match(p_saved jsonb,p_current jsonb,p_scope text,p_unit text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE saved_unit jsonb;current_unit jsonb;snapshot jsonb;costs jsonb;closing_month text;org text;customer text;side integer;table_name text;filtered jsonb;ignored_doc_ids text[];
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
 -- Unit reports use their own costs; supplier invoices are selected by competence.
 -- Unknown, foreign or ambiguous rows are always retained and compared exactly.
 IF closing_month ~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$'
  AND nullif(org,'') IS NOT NULL AND nullif(customer,'') IS NOT NULL
  AND (p_saved->'financial')-'tables'=(p_current->'financial')-'tables'
  AND p_saved#>>'{financial,formatVersion}'='financial-sources-1.0'
  AND jsonb_typeof(p_saved#>'{financial,tables,consumer_units}')='array'
  AND p_saved#>'{financial,tables,consumer_units}'=p_current#>'{financial,tables,consumer_units}' THEN
  FOR side IN 1..2 LOOP
   snapshot:=CASE side WHEN 1 THEN p_saved ELSE p_current END;
   -- Monthly inputs, fee exceptions and parameters starting in a future month
   -- cannot change an earlier closing. Keep shared contracts and prior evidence.
   FOREACH table_name IN ARRAY ARRAY['calculation_monthly_inputs','management_fee_allocations','calculation_parameters'] LOOP
    IF jsonb_typeof(snapshot#>array['financial','tables',table_name])='array' THEN
     SELECT coalesce(jsonb_agg(entry ORDER BY ordinal),'[]') INTO filtered
     FROM jsonb_array_elements(snapshot#>array['financial','tables',table_name]) WITH ORDINALITY AS items(entry,ordinal)
     WHERE NOT coalesce(jsonb_typeof(entry)='object'
      AND entry->>'organization_id'=org AND entry->>'customer_id'=customer
      AND CASE WHEN table_name='management_fee_allocations' THEN
       jsonb_typeof(snapshot#>'{financial,tables,management_contracts}')='array'
       AND EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot#>'{financial,tables,management_contracts}')contract
        WHERE contract->>'id'=entry->>'contract_id' AND contract->>'organization_id'=org AND contract->>'customer_id'=customer)
      ELSE EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot#>'{financial,tables,consumer_units}')u
       WHERE u->>'id'=entry->>'consumer_unit_id' AND u->>'organization_id'=org AND u->>'customer_id'=customer) END
      AND CASE WHEN table_name='calculation_parameters' THEN
       entry->>'start_date' ~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])-01$' AND left(entry->>'start_date',7)>closing_month
      ELSE entry->>'month' ~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$' AND entry->>'month'>closing_month END,false);
     snapshot:=jsonb_set(snapshot,array['financial','tables',table_name],filtered);
    END IF;
   END LOOP;
   ignored_doc_ids:=ARRAY[]::text[];
   IF jsonb_typeof(snapshot#>'{financial,tables,documents}')='array' THEN
    SELECT coalesce(array_agg(d->>'id'),ARRAY[]::text[]) INTO ignored_doc_ids
    FROM jsonb_array_elements(snapshot#>'{financial,tables,documents}')d
    WHERE jsonb_typeof(d)='object' AND nullif(d->>'id','') IS NOT NULL
     AND d->>'organization_id'=org AND d->>'customer_id'=customer
     AND EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot#>'{financial,tables,consumer_units}')u
      WHERE u->>'id'=d->>'consumer_unit_id' AND u->>'organization_id'=org AND u->>'customer_id'=customer)
     AND (SELECT count(*) FROM jsonb_array_elements(snapshot#>'{financial,tables,documents}')parent WHERE parent->>'id'=d->>'id')=1
     AND d->>'reference_month' ~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])-01(T00:00:00([.]0+)?(Z|[+]00:00)?|)$'
     AND ((d->>'document_type'='INVOICE_SUPPLIER' AND left(d->>'reference_month',7)<>closing_month)
      OR (d->>'document_type'='INVOICE_DISTRIBUTOR' AND left(d->>'reference_month',7)>closing_month));
   END IF;
   -- OCR children of those exact documents cannot affect this closing either.
   FOREACH table_name IN ARRAY ARRAY['document_ocr_results','document_ocr_demand_reviews'] LOOP
    IF jsonb_typeof(snapshot#>array['financial','tables',table_name])='array' THEN
     SELECT coalesce(jsonb_agg(entry ORDER BY ordinal),'[]') INTO filtered
     FROM jsonb_array_elements(snapshot#>array['financial','tables',table_name]) WITH ORDINALITY AS items(entry,ordinal)
     WHERE NOT coalesce(jsonb_typeof(entry)='object' AND entry->>'organization_id'=org
      AND entry->>'document_id'=ANY(ignored_doc_ids),false);
     snapshot:=jsonb_set(snapshot,array['financial','tables',table_name],filtered);
    END IF;
   END LOOP;
   FOREACH table_name IN ARRAY ARRAY['calculation_monthly_costs','documents'] LOOP
    IF jsonb_typeof(snapshot#>array['financial','tables',table_name]) IS DISTINCT FROM 'array' THEN CONTINUE;END IF;
    SELECT coalesce(jsonb_agg(entry ORDER BY ordinal),'[]') INTO filtered
    FROM jsonb_array_elements(snapshot#>array['financial','tables',table_name]) WITH ORDINALITY AS items(entry,ordinal)
    WHERE NOT coalesce(jsonb_typeof(entry)='object'
     AND entry->>'organization_id'=org AND entry->>'customer_id'=customer
     AND EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot#>'{financial,tables,consumer_units}')u
      WHERE u->>'id'=entry->>'consumer_unit_id' AND u->>'organization_id'=org AND u->>'customer_id'=customer)
     AND CASE table_name
      WHEN 'calculation_monthly_costs' THEN p_scope='UNIT' AND nullif(btrim(p_unit),'') IS NOT NULL
       AND entry->>'consumer_unit_id'<>p_unit
       AND entry->>'month' ~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$'
       AND EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot#>'{financial,tables,consumer_units}')u
        WHERE u->>'id'=p_unit AND u->>'organization_id'=org AND u->>'customer_id'=customer)
      WHEN 'documents' THEN entry->>'id'=ANY(ignored_doc_ids)
      ELSE false END,false);
    snapshot:=jsonb_set(snapshot,array['financial','tables',table_name],filtered);
   END LOOP;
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
-- Preserve the private ACL, immutable reports and atomic approval/publication guards.
NOTIFY pgrst,'reload schema';
COMMIT;
