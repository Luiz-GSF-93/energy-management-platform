BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.read_backoffice_published_measurements(
 p_org text, p_actor text, p_role text, p_platform boolean,
 p_from text, p_to text, p_customer text, p_unit text
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH authorized AS MATERIALIZED (
  SELECT public.read_eva_closing_publications(
   p_org,p_actor,p_role,p_platform,false,p_from,p_to,p_customer
  ) AS publications
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'publicationId',p->>'id','sourceHash',v.payload_hash,'unitId',u->>'id',
  'month',p#>>'{projection,month}','measurements',m.values
 )), '[]'::jsonb)
 FROM authorized
 CROSS JOIN LATERAL jsonb_array_elements(authorized.publications) p
 JOIN public.eva_assisted_closing_versions v
  ON v.organization_id=p_org AND v.id=(p->>'closingId')::uuid
  AND v.customer_id=(p#>>'{projection,customerId}') AND v.payload_hash=p->>'sourceHash'
 CROSS JOIN LATERAL jsonb_array_elements(v.report->'units') u
 CROSS JOIN LATERAL (
  WITH fields AS (
   SELECT item->>'key' AS field_key,min(item->>'value') AS field_value
   FROM jsonb_array_elements(u->'fields') item
   WHERE item->>'key' IN ('demandSingle','demandPeak','demandOffPeak','consumptionTotal','consumptionPeak',
    'consumptionOffPeak','reactiveTotal','reactiveBilledPeakKwh','reactiveBilledOffPeakKwh',
    'unit:contracted_demand','unit:contracted_demand_peak','unit:contracted_demand_off_peak')
    AND item->>'state'='FILLED'
   GROUP BY item->>'key'
   HAVING count(*)=1 AND min(item->>'value') ~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,9})?$'
  )
  SELECT jsonb_object_agg(field_key,field_value) AS values
  FROM (
   SELECT field_key,field_value FROM fields
   UNION ALL
   SELECT field_key||'_tolerance',(field_value::numeric*1.05)::text FROM fields
   WHERE field_key IN ('unit:contracted_demand','unit:contracted_demand_peak','unit:contracted_demand_off_peak')
  ) measurements
 ) m
 WHERE p->>'state'='PUBLISHED' AND m.values IS NOT NULL
  AND (p_unit IS NULL OR u->>'id'=p_unit)
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(p#>'{projection,financial,units}') published_unit
   WHERE published_unit->>'id'=u->>'id')
$$;
REVOKE ALL ON FUNCTION public.read_backoffice_published_measurements(text,text,text,boolean,text,text,text,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_backoffice_published_measurements(text,text,text,boolean,text,text,text,text)
 TO service_role;

UPDATE public.backoffice_prepared_finance
 SET source_revision=NULL,lease=NULL,lease_until=NULL,next_attempt_at=now()
 WHERE payload IS NOT NULL;

NOTIFY pgrst,'reload schema';
COMMIT;
