BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.backoffice_finance_revision(p_org text) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT md5(jsonb_build_array('backoffice-finance/2',to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'),
  (SELECT coalesce(jsonb_agg(jsonb_build_array(g.customer_id,g.generation) ORDER BY g.customer_id),'[]'::jsonb)
   FROM public.portal_prepared_generations g WHERE g.organization_id=p_org),
  (SELECT coalesce(jsonb_agg(jsonb_build_array(c.id,c.status,c.deleted_at) ORDER BY c.id),'[]'::jsonb)
   FROM public.customers c WHERE c.organization_id=p_org))::text)
$$;

ALTER TABLE public.backoffice_prepared_finance
 ADD COLUMN query jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(query)='object' AND octet_length(query::text)<=1024),
 ADD COLUMN query_key text GENERATED ALWAYS AS (md5(query::text)) STORED,
 ADD COLUMN requested_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.backoffice_prepared_finance DROP CONSTRAINT backoffice_prepared_finance_pkey,
 ADD PRIMARY KEY(organization_id,year,query_key);

CREATE FUNCTION public.backoffice_finance_filtered(p_org text,p_actor text,p_role text,p_platform boolean,p_year integer,p_query jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v public.backoffice_prepared_finance;
BEGIN
 IF NOT public.backoffice_finance_licensed(p_org) OR p_year NOT BETWEEN 2000 AND 2199 THEN
  RAISE EXCEPTION 'Report license unavailable' USING ERRCODE='42501';
 END IF;
 IF p_platform THEN
  PERFORM public.assert_license_platform_actor(p_actor::uuid);
  IF NOT EXISTS(SELECT 1 FROM public.platform_organization_sessions WHERE organization_id=p_org
     AND user_id::text=p_actor AND revoked_at IS NULL AND expires_at>now()) THEN
   RAISE EXCEPTION 'Report organization session unavailable' USING ERRCODE='42501';
  END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM public.backoffice_finance_delegates(p_org) d WHERE d.actor=p_actor AND d.role_id=p_role) THEN
  RETURN NULL;
 END IF;
 IF jsonb_typeof(p_query) IS DISTINCT FROM 'object'
    OR octet_length(p_query::text)>1024
    OR p_query-ARRAY['from','to','customerId','unitId','compareFrom','compareTo','compareUnitId']<>'{}'::jsonb
    OR EXISTS(SELECT 1 FROM jsonb_each(p_query) j WHERE jsonb_typeof(j.value)<>'string')
    OR coalesce(p_query->>'from','') !~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$'
    OR coalesce(p_query->>'to','') !~ '^(20|21)[0-9]{2}-(0[1-9]|1[0-2])$'
    OR left(p_query->>'from',4)<>p_year::text THEN
  RAISE EXCEPTION 'Invalid report filters' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v FROM public.backoffice_prepared_finance
 WHERE organization_id=p_org AND year=p_year AND query_key=md5(p_query::text) AND query=p_query;
 IF v.payload IS NOT NULL AND v.source_revision=public.backoffice_finance_revision(p_org) THEN RETURN v.payload; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.backoffice_finance_delegates(p_org)) THEN RETURN NULL; END IF;
 IF v.organization_id IS NOT NULL THEN
  IF v.requested_at<now()-interval '1 day' THEN
   UPDATE public.backoffice_prepared_finance SET requested_at=now()
   WHERE organization_id=p_org AND year=p_year AND query_key=v.query_key;
  END IF;
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org,61531));
  IF (SELECT count(*) FROM public.backoffice_prepared_finance WHERE organization_id=p_org
      AND query<>'{}'::jsonb AND requested_at>=now()-interval '30 days')<64 THEN
   INSERT INTO public.backoffice_prepared_finance(organization_id,year,query) VALUES(p_org,p_year,p_query)
   ON CONFLICT DO NOTHING;
  END IF;
 END IF;
 RETURN NULL;
END$$;
REVOKE ALL ON FUNCTION public.backoffice_finance_filtered(text,text,text,boolean,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.backoffice_finance_filtered(text,text,text,boolean,integer,jsonb) TO service_role;

-- Keep the automatic default seed and claim the most recently used filters
-- after the default is ready. A lease still identifies just one result.
DO $migration$
DECLARE definition text; changed text;
BEGIN
 definition:=pg_get_functiondef('public.backoffice_finance_claim()'::regprocedure);
 changed:=replace(definition,'AND s.year=extract(year',
                            'AND s.query=''{}''::jsonb AND s.year=extract(year');
 changed:=replace(changed,'AND (s.payload IS NULL OR s.source_revision',
                          'AND (s.query=''{}''::jsonb OR s.requested_at>=now()-interval ''30 days'') AND (s.payload IS NULL OR s.source_revision');
 changed:=replace(changed,'ORDER BY s.next_attempt_at,s.organization_id,s.year',
                          'ORDER BY (s.query<>''{}''::jsonb),s.next_attempt_at,s.organization_id,s.year,s.query_key');
 changed:=replace(changed,'WHERE organization_id=v.organization_id AND year=v.year RETURNING',
                          'WHERE organization_id=v.organization_id AND year=v.year AND query_key=v.query_key RETURNING');
 changed:=replace(changed,'''revision'',public.backoffice_finance_revision(v.organization_id),',
                          '''query'',v.query,''revision'',public.backoffice_finance_revision(v.organization_id),');
 IF changed=definition OR position('query_key=v.query_key' in changed)=0
    OR position('''query'',v.query' in changed)=0
    OR position('s.requested_at' in changed)=0 THEN RAISE EXCEPTION 'Review backoffice preparation claim baseline'; END IF;
 EXECUTE changed;

 definition:=pg_get_functiondef('public.backoffice_finance_view(text,text,text,boolean,integer)'::regprocedure);
 changed:=replace(definition,'WHERE organization_id=p_org AND year=p_year;',
                            'WHERE organization_id=p_org AND year=p_year AND query=''{}''::jsonb;');
 IF changed=definition THEN RAISE EXCEPTION 'Review annual report baseline'; END IF;
 EXECUTE changed;
END $migration$;
NOTIFY pgrst,'reload schema';

COMMIT;
