-- Read the immutable publication first, inside the authenticated tenant scope.
-- Do not expand a security-barrier projection once for every join/predicate.
BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='60s';
DO $optimize$
DECLARE target oid:='public.read_eva_closing_publications(text,text,text,boolean,boolean,text,text,text)'::regprocedure;
 source text; expected text; header text; body text; dep record; cut integer;
 marker text:=' SELECT count(*) INTO n FROM portal_scope.eva_closing_publications p';
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN
  RAISE EXCEPTION 'Review portal source revisions before publication optimization' USING ERRCODE='55000';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM portal_scope.routines WHERE original_oid=target AND root) THEN RAISE EXCEPTION 'Missing publication gateway';END IF;
 source:=pg_get_functiondef(target);
 header:=left(source,strpos(source,'AS $function$')-1); body:=substr(source,strpos(source,'AS $function$'));
 IF header='' THEN RAISE EXCEPTION 'Unexpected publication source format';END IF;
 header:=replace(header,'FUNCTION public.read_eva_closing_publications(','FUNCTION portal_scope.read_eva_closing_publications(');
 FOR dep IN SELECT DISTINCT original_name AS name FROM portal_scope.routines LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:]]*[(])','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 FOR dep IN SELECT relname AS name FROM pg_class WHERE relnamespace='portal_scope'::regnamespace AND relkind='v' LOOP
  body:=regexp_replace(body,'public[.]'||dep.name||'([[:space:];,%)]|$)','portal_scope.'||dep.name||'\1','g');
 END LOOP;
 expected:=pg_get_functiondef('portal_scope.read_eva_closing_publications(text,text,text,boolean,boolean,text,text,text)'::regprocedure);
 IF header||body IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Publication runtime requires independent review' USING ERRCODE='55000';END IF;
 cut:=strpos(body,marker);
 IF cut=0 OR (length(body)-length(replace(body,marker,'')))/length(marker)<>1 THEN RAISE EXCEPTION 'Unexpected publication query';END IF;
 -- The complete period, license, membership, permission and customer checks
 -- above this marker are retained byte for byte, including their row locks.
 body:=left(body,cut-1)||$query$
 IF portal_scope.context()->>'organizationId' IS DISTINCT FROM p_org
 OR portal_scope.context()->>'userId' IS DISTINCT FROM p_actor
 OR portal_scope.context()->>'roleId' IS DISTINCT FROM p_role
 OR portal_scope.context()->>'customerId' IS DISTINCT FROM p_customer
 OR jsonb_typeof(portal_scope.context()->'unitIds') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Authenticated publication scope required' USING ERRCODE='42501';
 END IF;
 WITH candidates AS MATERIALIZED (
  SELECT p.id,p.closing_id,p.source_hash,p.created_at,p.customer_id,p.projection AS original_projection,v.payload_hash
  FROM public.eva_closing_publications p
  JOIN public.eva_assisted_closing_versions v ON v.organization_id=p.organization_id AND v.id=p.closing_id
  WHERE p.organization_id=p_org AND p.customer_id=p_customer AND v.month BETWEEN p_from AND p_to
 ), projected AS MATERIALIZED (
  SELECT c.*,portal_scope.publication_projection(c.original_projection) AS projection FROM candidates c
 ), visible AS MATERIALIZED (
  SELECT * FROM projected WHERE projection IS NOT NULL
 )
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_object('id',p.id,'closingId',p.closing_id,'sourceHash',p.source_hash,
   'publishedAt',p.created_at,'state',(SELECT e.state FROM public.eva_closing_publication_events e
     WHERE e.organization_id=p_org AND e.publication_id=p.id ORDER BY e.sequence DESC LIMIT 1),'projection',p.projection)
   ORDER BY p.created_at,p.id) FILTER(WHERE p.source_hash=p.payload_hash
    AND p.projection->>'sourceHash'=p.payload_hash AND p.projection->>'organizationId'=p_org
    AND p.projection->>'customerId'=p.customer_id
    AND EXISTS(SELECT 1 FROM public.customers c WHERE c.id=p.customer_id AND c.organization_id=p_org AND c.deleted_at IS NULL)
    AND (SELECT e.state FROM public.eva_assisted_closing_events e WHERE e.organization_id=p_org
      AND e.closing_id=p.closing_id ORDER BY e.sequence DESC LIMIT 1)='APPROVED'),'[]') INTO n,result FROM visible p;
 IF n>=500 THEN RAISE EXCEPTION 'Publication history too large' USING ERRCODE='22023';END IF;
 RETURN result;
END$function$
$query$;
 EXECUTE header||body;
 REVOKE ALL ON FUNCTION portal_scope.read_eva_closing_publications(text,text,text,boolean,boolean,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
 -- Public source and its registry digest deliberately remain unchanged.
END $optimize$;
NOTIFY pgrst,'reload schema';
COMMIT;
