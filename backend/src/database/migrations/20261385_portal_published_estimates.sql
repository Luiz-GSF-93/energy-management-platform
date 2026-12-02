BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s';
-- Additive read facts: immutable published amounts, never current drafts or approval changes.
CREATE TABLE public.portal_closing_estimate_facts(
 organization_id text NOT NULL,customer_id text NOT NULL,closing_id uuid NOT NULL,unit_id text NOT NULL,source_hash text NOT NULL,
 estimates jsonb NOT NULL CHECK(jsonb_typeof(estimates)='array'),PRIMARY KEY(organization_id,closing_id,unit_id));
ALTER TABLE public.portal_closing_estimate_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_closing_estimate_facts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_closing_estimate_facts FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.prepare_portal_published_estimates(p_closing uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $facts$
 INSERT INTO public.portal_closing_estimate_facts(organization_id,customer_id,closing_id,unit_id,source_hash,estimates)
 SELECT v.organization_id,v.customer_id,v.id,u->>'id',v.payload_hash,proof.body
 FROM public.eva_assisted_closing_versions v CROSS JOIN LATERAL jsonb_array_elements(v.report->'units') u
 CROSS JOIN LATERAL(SELECT coalesce(jsonb_agg(jsonb_build_object('format',f#>>'{value,format}','state',f#>>'{value,state}','month',f#>>'{value,month}','total',f#>>'{value,total}','items',(SELECT coalesce(jsonb_agg(jsonb_build_object('key',i->>'key','amount',i->>'amount','effect',i->>'effect','category',i->>'category','scenario',i->>'scenario','nature',i->>'nature')),'[]') FROM jsonb_array_elements(coalesce(f#>'{value,items}','[]')) i))),'[]') AS body FROM jsonb_array_elements(coalesce(u->'fields','[]')) f WHERE f->>'key'='ccee:estimate' AND f->>'state'='FILLED') proof
 WHERE v.id=p_closing AND nullif(u->>'id','') IS NOT NULL AND jsonb_array_length(proof.body)>0 ON CONFLICT DO NOTHING
$facts$;
REVOKE ALL ON FUNCTION public.prepare_portal_published_estimates(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.portal_published_estimates_trigger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN IF TG_TABLE_NAME='eva_assisted_closing_versions' THEN PERFORM public.prepare_portal_published_estimates(NEW.id);ELSE PERFORM public.prepare_portal_published_estimates(NEW.closing_id);END IF;RETURN NEW;END$$;
REVOKE ALL ON FUNCTION public.portal_published_estimates_trigger() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER prepare_portal_estimates AFTER INSERT ON public.eva_assisted_closing_versions FOR EACH ROW EXECUTE FUNCTION public.portal_published_estimates_trigger();
CREATE TRIGGER prepare_existing_portal_estimates AFTER INSERT ON public.eva_closing_publications FOR EACH ROW EXECUTE FUNCTION public.portal_published_estimates_trigger();
CREATE FUNCTION public.portal_published_estimates_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'Published estimate facts are immutable' USING ERRCODE='42501';END$$;
REVOKE ALL ON FUNCTION public.portal_published_estimates_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER portal_estimates_immutable BEFORE UPDATE OR DELETE ON public.portal_closing_estimate_facts FOR EACH ROW EXECUTE FUNCTION public.portal_published_estimates_immutable();
SELECT public.prepare_portal_published_estimates(closing_id) FROM (SELECT DISTINCT closing_id FROM public.eva_closing_publications) published;
DO $migration$ DECLARE source text; marker text := 'jsonb_build_object(''unitContext'''; replacement text; BEGIN
 source:=pg_get_functiondef('public.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text)'::regprocedure);
 IF (length(source)-length(replace(source,marker,'')))/length(marker)<>1 THEN RAISE EXCEPTION 'Published component projection changed'; END IF;
 replacement:=$patch$jsonb_build_object('publishedEstimates',coalesce((SELECT ef.estimates FROM public.portal_closing_estimate_facts ef WHERE ef.organization_id=v.organization_id AND ef.customer_id=v.customer_id AND ef.closing_id=v.id AND ef.source_hash=v.payload_hash AND ef.unit_id=unit->>'id'),'[]'), 'unitContext'$patch$;
 EXECUTE replace(source,marker,replacement);
END $migration$;
NOTIFY pgrst,'reload schema';
COMMIT;
