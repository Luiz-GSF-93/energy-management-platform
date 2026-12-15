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
COMMIT;
