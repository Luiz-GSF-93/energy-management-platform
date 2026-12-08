BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='30s';

-- Apply the unit-scoped completion change to the existing isolated copy.
-- Advance its source witness only after verifying the two bodies agree.
DO $sync$
DECLARE
 original oid := 'public.eva_intake_published_completions(text,uuid[])'::regprocedure;
 scoped oid := 'portal_scope.eva_intake_published_completions(text,uuid[])'::regprocedure;
 definition text;
 original_body text;
 scoped_body text;
 needle text := 'AND newer.version>v.version AND (SELECT';
 revised text := 'AND newer.version>v.version AND EXISTS (SELECT 1 FROM jsonb_array_elements(newer.report->''units'') AS unit WHERE unit->>''id''=i.unit_id) AND (SELECT';
BEGIN
 SELECT pg_get_functiondef(scoped) INTO definition;
 IF strpos(definition,revised)=0 THEN
  IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Unexpected scoped completion definition'; END IF;
  EXECUTE replace(definition,needle,revised);
 END IF;
 SELECT regexp_replace(prosrc,'[[:space:]]+',' ','g') INTO original_body FROM pg_proc WHERE oid=original;
 SELECT regexp_replace(replace(prosrc,'portal_scope.','public.'),'[[:space:]]+',' ','g') INTO scoped_body FROM pg_proc WHERE oid=scoped;
 IF original_body IS DISTINCT FROM scoped_body THEN
  RAISE EXCEPTION 'Portal completion definitions differ beyond schema scope';
 END IF;
 UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original)
 WHERE original_oid=original AND original_name='eva_intake_published_completions' AND root;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing portal completion source tracking'; END IF;
END $sync$;

NOTIFY pgrst,'reload schema';
COMMIT;
