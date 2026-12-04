BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.portal_prepared_views
  ADD COLUMN refresh_financial_facts boolean NOT NULL DEFAULT false;

-- A backfill may retain a payload only while it is the current publication
-- generation. Each read still performs the original live authorization.
DO $upgrade$
DECLARE ns text; target oid; definition text; original text; replacement text;
BEGIN
  original := 'v.generation=revision AND v.state=''READY''';
  replacement := 'v.generation=revision AND (v.state=''READY'' OR (v.refresh_financial_facts AND v.state IN(''BUILDING'',''RETRY'') AND v.payload IS NOT NULL))';
  FOREACH ns IN ARRAY ARRAY['public','portal_scope'] LOOP
    SELECT p.oid INTO STRICT target FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=ns AND p.proname='portal_prepared_view';
    definition:=pg_get_functiondef(target);
    IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Review prepared read definition'; END IF;
    EXECUTE replace(definition,original,replacement);
    IF ns='public' THEN
      UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_oid=target;
    END IF;
  END LOOP;

  SELECT pg_get_functiondef('public.portal_prepared_claim()'::regprocedure) INTO definition;
  original:='WHERE (p.state<>''READY'' OR';
  IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Review prepared claim definition'; END IF;
  definition:=replace(definition,original,'WHERE (p.refresh_financial_facts OR p.state<>''READY'' OR');
  original:='ORDER BY p.requested_at,p.cache_key';
  IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Review prepared claim priority'; END IF;
  replacement:=$priority$ORDER BY
    (p.refresh_financial_facts AND p.payload IS NOT NULL AND p.generation=g.generation),
    (p.query ?| ARRAY['unitId','unitIds','month','months'] OR
      (p.query ? 'from' AND
       (right(p.query->>'from',2)<>'01' OR p.query->>'to'<>left(p.query->>'from',4)||'-12'))),
    p.requested_at,p.cache_key$priority$;
  EXECUTE replace(definition,original,replacement);

  SELECT pg_get_functiondef('public.portal_prepared_finish(text,uuid,bigint,jsonb,boolean)'::regprocedure) INTO definition;
  original:='IF p_failed OR revision<>p_generation OR v.lease_until<now() THEN';
  IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Review prepared finish guards'; END IF;
  definition:=replace(definition,original,
    'IF p_failed OR revision<>p_generation OR v.lease_until<now() OR (v.refresh_financial_facts AND jsonb_typeof(p_payload->''preparedUnitFacts'') IS DISTINCT FROM ''object'') THEN');
  original:='UPDATE public.portal_prepared_views SET generation=revision,payload=p_payload';
  IF strpos(definition,original)=0 THEN RAISE EXCEPTION 'Review prepared finish definition'; END IF;
  EXECUTE replace(definition,original,'UPDATE public.portal_prepared_views SET refresh_financial_facts=false,generation=revision,payload=p_payload');
END
$upgrade$;

-- Deployment runs this migration after the updated worker is healthy. Older
-- annual snapshots remain available while the worker fills their unit facts.
UPDATE public.portal_prepared_views p
SET refresh_financial_facts=true,next_attempt=now()
FROM public.portal_prepared_generations g
WHERE p.organization_id=g.organization_id AND p.customer_id=g.customer_id
  AND p.generation=g.generation AND p.state='READY'
  AND p.kind='financial' AND p.format='portal-prepared/1'
  AND p.payload IS NOT NULL AND NOT p.payload ? 'preparedUnitFacts'
  AND NOT p.query ? 'unitIds'
  AND right(p.query->>'from',2)='01' AND p.query->>'to'=left(p.query->>'from',4)||'-12';

COMMIT;

