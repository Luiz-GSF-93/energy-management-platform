BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The current-generation ready payload remains readable while the worker
-- extends it with the unit facts needed for fast scoped price charts.
DO $upgrade$
DECLARE definition text;
  original text:='(v.refresh_financial_facts AND jsonb_typeof(p_payload->''preparedUnitFacts'') IS DISTINCT FROM ''object'')';
  replacement text:='(v.refresh_financial_facts AND jsonb_typeof(p_payload->(CASE WHEN v.kind=''prices'' THEN ''preparedPriceFacts'' ELSE ''preparedUnitFacts'' END)) IS DISTINCT FROM ''object'')';
BEGIN
  SELECT pg_get_functiondef('public.portal_prepared_finish(text,uuid,bigint,jsonb,boolean)'::regprocedure) INTO definition;
  IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Review prepared facts refresh guard'; END IF;
  EXECUTE replace(definition,original,replacement);
END
$upgrade$;

UPDATE public.portal_prepared_views p
SET refresh_financial_facts=true,next_attempt=now()
FROM public.portal_prepared_generations g
WHERE p.organization_id=g.organization_id AND p.customer_id=g.customer_id
  AND p.generation=g.generation AND p.state='READY'
  AND p.kind='prices' AND p.format='portal-prepared/1'
  AND p.payload IS NOT NULL AND NOT p.payload ? 'preparedPriceFacts'
  AND NOT p.query ?| ARRAY['unitId','unitIds'];

COMMIT;

