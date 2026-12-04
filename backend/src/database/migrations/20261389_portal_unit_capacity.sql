BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s';
-- Technical query capacity only. Contract quotas, customer grants, and parent
-- license enforcement are intentionally unchanged. Keep optimized private SQL.
DO $capacity$
DECLARE edit record;routine record;d text;before text;changed integer;constraint_name text;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines WHERE source_hash IS DISTINCT FROM portal_scope.function_signature(original_oid)) THEN RAISE EXCEPTION 'Review portal source revisions' USING ERRCODE='55000';END IF;
 FOR edit IN SELECT * FROM (VALUES
 ('portal_customer_scope','jsonb_array_length(units) NOT BETWEEN 1 AND 100','jsonb_array_length(units) NOT BETWEEN 1 AND 500'),
 ('manage_portal_customer_access','octet_length(p_body::text)>20000','octet_length(p_body::text)>64000'),
 ('manage_portal_customer_access','jsonb_array_length(p_body->''unitIds'')>100','jsonb_array_length(p_body->''unitIds'')>500'),
 ('capture_financial_sources','cardinality(ids)>100','cardinality(ids)>500'),
 ('project_eva_approved_publication','jsonb_array_length(r.report->''units'') NOT BETWEEN 1 AND 100','jsonb_array_length(r.report->''units'') NOT BETWEEN 1 AND 500'),
 ('read_eva_closing_publications','IF n>=500 THEN','IF n>=20000 THEN'),
 ('read_portal_financial_components_v2','jsonb_array_length(result)+jsonb_array_length(legacy)>1200','jsonb_array_length(result)+jsonb_array_length(legacy)>6000'),
 ('portal_workspace_action_before_month_guard','jsonb_array_length(result)>100 THEN RAISE EXCEPTION ''Scope too large''' ,'jsonb_array_length(result)>500 THEN RAISE EXCEPTION ''Scope too large''' )
 ) e(name,old_value,new_value) LOOP
  changed:=0;
  FOR routine IN SELECT p.oid,n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname=edit.name AND n.nspname IN('public','portal_scope') LOOP
   d:=pg_get_functiondef(routine.oid);before:=d;
   IF strpos(d,edit.old_value)=0 THEN RAISE EXCEPTION 'Capacity rule changed: %.%',routine.nspname,edit.name;END IF;
   d:=replace(d,edit.old_value,edit.new_value);EXECUTE d;changed:=changed+1;
  END LOOP;
  IF changed=0 THEN RAISE EXCEPTION 'Missing capacity function: %',edit.name;END IF;
 END LOOP;
 SELECT conname INTO STRICT constraint_name FROM pg_constraint WHERE conrelid='public.portal_customer_access'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%cardinality(unit_ids) <= 100%';
 EXECUTE format('ALTER TABLE public.portal_customer_access DROP CONSTRAINT %I',constraint_name);
 ALTER TABLE public.portal_customer_access ADD CONSTRAINT portal_customer_access_unit_capacity CHECK(cardinality(unit_ids)<=500);
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_name IN('portal_customer_scope','manage_portal_customer_access','capture_financial_sources','project_eva_approved_publication','read_eva_closing_publications','read_portal_financial_components_v2','portal_workspace_action_before_month_guard');
END $capacity$;
NOTIFY pgrst,'reload schema';
COMMIT;
