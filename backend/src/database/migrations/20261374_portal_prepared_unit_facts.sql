-- Prepared, indexed read facts. No browser-side OCR, financial recalculation or approval.
BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='60s';
CREATE TABLE public.portal_closing_unit_facts(
 organization_id text NOT NULL,customer_id text NOT NULL,closing_id uuid NOT NULL,unit_id text NOT NULL,source_hash text NOT NULL,
 unit_body jsonb NOT NULL,unit_context jsonb,PRIMARY KEY(organization_id,closing_id,unit_id),
 CHECK(unit_body->>'id'=unit_id));
CREATE INDEX portal_closing_unit_facts_customer ON public.portal_closing_unit_facts(organization_id,customer_id,unit_id,closing_id);
ALTER TABLE public.portal_closing_unit_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_closing_unit_facts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_closing_unit_facts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.prepare_portal_closing_unit_facts(p_closing uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $facts$
 INSERT INTO public.portal_closing_unit_facts(organization_id,customer_id,closing_id,unit_id,source_hash,unit_body,unit_context)
SELECT v.organization_id,v.customer_id,v.id,u->>'id',v.payload_hash,
 jsonb_build_object('id',u->'id','name',u->'name','documentId',u->'documentId','sourceHash',u->'sourceHash',
 'acr',u->'acr','aclBeforeFees',u->'aclBeforeFees','aclAfterFees',u->'aclAfterFees','totalFees',u->'totalFees',
 'prepared',jsonb_build_object('invoice',jsonb_build_object('amount',u#>'{prepared,invoice,amount}'),'supplier',jsonb_build_object('amount',u#>'{prepared,supplier,amount}')),
 'fields',coalesce((SELECT jsonb_agg(f) FROM jsonb_array_elements(coalesce(u->'fields','[]'))f WHERE f->>'state'='FILLED' AND f->>'key' IN('consumptionTotal','consumptionPeak','consumptionOffPeak','supplier:tax','costs:monthly','demandSingle','demandPeak','demandOffPeak','unit:contracted_demand','unit:contracted_demand_peak','unit:contracted_demand_off_peak')),'[]'),
 'methodology',jsonb_build_object('method',u#>'{methodology,method}','taxes',coalesce(u#>'{methodology,taxes}','[]'),'retained',coalesce(u#>'{methodology,retained}','[]'),'lines',coalesce((SELECT jsonb_agg(l) FROM jsonb_array_elements(coalesce(u#>'{methodology,lines}','[]'))l WHERE l->>'component'='TE'),'[]')),
 'sources',jsonb_build_object('contractDraft',jsonb_build_object('consumedCostSources',coalesce(u#>'{sources,contractDraft,consumedCostSources}','[]')))),
 (SELECT jsonb_build_object('freeMarket',x->'free_market','state',x->'state','tariffGroup',x->'tariff_group','tariffSubgroup',x->'tariff_subgroup','tariffModality',x->'tariff_modality','voltage',x->'voltage') FROM jsonb_array_elements(coalesce(v.source_snapshot#>'{financial,tables,consumer_units}','[]'))x WHERE x->>'id'=u->>'id' AND x->>'organization_id'=v.organization_id LIMIT 1)
 FROM public.eva_assisted_closing_versions v CROSS JOIN LATERAL jsonb_array_elements(v.report->'units')u
 WHERE v.id=p_closing AND nullif(u->>'id','') IS NOT NULL ON CONFLICT DO NOTHING
$facts$;
REVOKE ALL ON FUNCTION public.prepare_portal_closing_unit_facts(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.portal_closing_unit_facts_trigger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN IF TG_TABLE_NAME='eva_assisted_closing_versions' THEN PERFORM public.prepare_portal_closing_unit_facts(NEW.id);ELSE PERFORM public.prepare_portal_closing_unit_facts(NEW.closing_id);END IF;RETURN NEW;END$$;
REVOKE ALL ON FUNCTION public.portal_closing_unit_facts_trigger() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER prepare_portal_closing_facts AFTER INSERT ON public.eva_assisted_closing_versions FOR EACH ROW EXECUTE FUNCTION public.portal_closing_unit_facts_trigger();
CREATE TRIGGER prepare_existing_portal_closing_facts AFTER INSERT ON public.eva_closing_publications FOR EACH ROW EXECUTE FUNCTION public.portal_closing_unit_facts_trigger();
CREATE FUNCTION public.portal_closing_facts_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'Published read facts are immutable' USING ERRCODE='42501';END$$;
REVOKE ALL ON FUNCTION public.portal_closing_facts_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER portal_closing_facts_immutable BEFORE UPDATE OR DELETE ON public.portal_closing_unit_facts FOR EACH ROW EXECUTE FUNCTION public.portal_closing_facts_immutable();
SELECT public.prepare_portal_closing_unit_facts(closing_id) FROM (SELECT DISTINCT closing_id FROM public.eva_closing_publications)published;
CREATE VIEW portal_scope.portal_closing_unit_facts WITH(security_barrier=true) AS SELECT f.* FROM public.portal_closing_unit_facts f WHERE portal_scope.row_allowed(f.organization_id,f.customer_id,f.unit_id,true,true,false) WITH LOCAL CHECK OPTION;
REVOKE ALL ON portal_scope.portal_closing_unit_facts FROM PUBLIC,anon,authenticated,service_role;
DO $patch$
DECLARE name text;target oid;d text;before text;old text;replacement text;dep record;header text;body text;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Review portal source revisions before preparing facts';END IF;
 FOREACH name IN ARRAY ARRAY['read_eva_published_components','read_portal_financial_components_v2','portal_presentation_action','energy_forecast_client_sources','portal_invoice_library'] LOOP
 SELECT p.oid INTO STRICT target FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=name;
 d:=pg_get_functiondef(target);before:=d;
 IF name='read_eva_published_components' THEN
  d:=replace(d,'CROSS JOIN LATERAL jsonb_array_elements(source_version.report->''units'')unit_body','JOIN (SELECT organization_id,customer_id,closing_id,source_hash,unit_context,unit_body AS fact_body FROM public.portal_closing_unit_facts) ready ON ready.organization_id=source_version.organization_id AND ready.customer_id=source_version.customer_id AND ready.closing_id=source_version.id AND ready.source_hash=source_version.payload_hash CROSS JOIN LATERAL (SELECT ready.fact_body AS unit_body) prepared_unit');
 ELSE
  old:='CROSS JOIN LATERAL jsonb_array_elements(v.report->''units'')';
  IF position(old IN d)=0 THEN RAISE EXCEPTION 'Review % unit source',name;END IF;
  -- Retain each existing JSON alias; substitute only its source relation.
  d:=replace(d,old,'JOIN (SELECT organization_id,customer_id,closing_id,source_hash,unit_context,unit_body AS fact_body FROM public.portal_closing_unit_facts) ready ON ready.organization_id=v.organization_id AND ready.customer_id=v.customer_id AND ready.closing_id=v.id AND ready.source_hash=v.payload_hash CROSS JOIN LATERAL (SELECT ready.fact_body AS value)');
  -- A scalar JSON alias was previously the SRF column name. Keep that scalar explicitly.
  IF name='read_portal_financial_components_v2' THEN d:=replace(d,'(SELECT ready.fact_body AS value) unit','(SELECT ready.fact_body AS unit) ready_unit');
  ELSIF name='energy_forecast_client_sources' THEN d:=replace(d,'(SELECT ready.fact_body AS value) vu','(SELECT ready.fact_body AS vu) ready_unit');
  ELSIF name='portal_invoice_library' THEN d:=replace(d,'(SELECT ready.fact_body AS value)unit_body','(SELECT ready.fact_body AS unit_body) ready_unit');
  ELSE d:=replace(d,'(SELECT ready.fact_body AS value)u','(SELECT ready.fact_body AS u) ready_unit');END IF;
 END IF;
 IF name='read_portal_financial_components_v2' THEN
 old:=$context$(SELECT jsonb_build_object('freeMarket',x->'free_market','state',x->'state','tariffGroup',x->'tariff_group','tariffSubgroup',x->'tariff_subgroup','tariffModality',x->'tariff_modality','voltage',x->'voltage') FROM jsonb_array_elements(coalesce(v.source_snapshot#>'{financial,tables,consumer_units}','[]')) x WHERE x->>'id'=r->>'unitId' AND x->>'organization_id'=p_org LIMIT 1)$context$;
 IF position(old IN d)=0 THEN RAISE EXCEPTION 'Review financial unit context';END IF;
 d:=replace(d,old,'ready.unit_context');
 END IF;
 IF d=before THEN RAISE EXCEPTION 'Review % source before applying prepared facts',name;END IF;
 EXECUTE d;
 d:=pg_get_functiondef(target);header:=left(d,strpos(d,'AS $function$')-1);body:=substr(d,strpos(d,'AS $function$'));
 IF header='' THEN RAISE EXCEPTION 'Review function source format';END IF;
 header:=replace(header,'FUNCTION public.'||name||'(','FUNCTION portal_scope.'||name||'(');
 FOR dep IN SELECT DISTINCT original_name AS name FROM portal_scope.routines LOOP
 body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:]]*[(])','portal_scope.'||dep.name||'\1','g');END LOOP;
 FOR dep IN SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='portal_scope' AND c.relkind='v' LOOP
 body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:];,%)]|$)','portal_scope.'||dep.name||'\1','g');END LOOP;
 EXECUTE header||body;
 EXECUTE format('REVOKE ALL ON FUNCTION portal_scope.%I(%s) FROM PUBLIC,anon,authenticated,service_role',name,(SELECT oidvectortypes(proargtypes) FROM pg_proc WHERE oid=target));
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_oid=target;
 IF NOT FOUND THEN RAISE EXCEPTION 'Scoped registry missing: %',name;END IF;
 END LOOP;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
