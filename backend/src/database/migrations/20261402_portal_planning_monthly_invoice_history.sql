BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Adjacent invoices can each contain a distinct older month. Retain ordered
-- monthly originals with a strict bound for background preparation.
DO $patch$
DECLARE
 reader regprocedure;
 definition text;
BEGIN
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN
  RAISE EXCEPTION 'Review portal source revisions before expanding invoice history';
 END IF;
 FOREACH reader IN ARRAY ARRAY['public.portal_planning_invoice_history(text,text,text,jsonb)'::regprocedure,'portal_scope.portal_planning_invoice_history(text,text,text,jsonb)'::regprocedure] LOOP
  definition:=pg_get_functiondef(reader);
  IF position('cardinality(used_months)>=12' IN definition)>0 THEN CONTINUE;END IF;
  IF position('cardinality(used_quarters)>=8' IN definition)=0 THEN
   RAISE EXCEPTION 'Unexpected invoice history bound';
  END IF;
  definition:=replace(definition,'quarter_key:=substring(candidate.month,1,4)||''-''||(((substring(candidate.month,6,2)::integer-1)/3)+1);','quarter_key:=candidate.month;');
  IF position('quarter_key:=candidate.month;' IN definition)=0 THEN RAISE EXCEPTION 'Unexpected invoice history selection';END IF;
  definition:=replace(replace(replace(definition,'used_quarters','used_months'),'quarter_key','month_key'),'cardinality(used_months)>=8','cardinality(used_months)>=12');
  EXECUTE definition;
 END LOOP;
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid)
 WHERE original_oid='public.portal_planning_invoice_history(text,text,text,jsonb)'::regprocedure;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
