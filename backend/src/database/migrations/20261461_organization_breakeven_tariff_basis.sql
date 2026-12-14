BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Use the approved distributor comparison and ACL invoice for the tariff-only
-- scenario. The public Portal runtime stays isolated from this backoffice RPC.
CREATE FUNCTION public.organization_breakeven_tariff_basis(
 p_org text,p_actor text,p_role text,p_platform boolean,p_from text,p_to text,p_customer text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'customerId',v.customer_id,'month',v.month,'unitId',u->>'id','publicationId',x->>'id',
  'sourceHash',x->>'sourceHash','acr',u#>>'{methodology,amount}','acl',u#>>'{prepared,invoice,amount}',
  'method',u#>>'{methodology,method}','libraryVersion',coalesce(u#>>'{methodology,library,version}',u#>>'{methodology,library,id}')
 )),'[]'::jsonb)
 FROM jsonb_array_elements(public.read_eva_closing_publications(
  p_org,p_actor,p_role,p_platform,false,p_from,p_to,p_customer
 )) x
 JOIN public.eva_assisted_closing_versions v ON v.organization_id=p_org
  AND v.id=(x->>'closingId')::uuid AND v.payload_hash=x->>'sourceHash'
  AND v.customer_id=x#>>'{projection,customerId}' AND v.month=x#>>'{projection,month}'
 CROSS JOIN LATERAL jsonb_array_elements(v.report->'units') u
 WHERE x->>'state'='PUBLISHED'
  AND (u#>'{methodology,missing}')='[]'::jsonb
  AND u#>>'{methodology,amount}' IS NOT NULL AND u#>>'{prepared,invoice,amount}' IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.organization_breakeven_tariff_basis(text,text,text,boolean,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.organization_breakeven_tariff_basis(text,text,text,boolean,text,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
