BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';
-- Presentation only: never hide a submitted revision from its approval queue.
-- Published snapshots remain excluded by eva_document_review_rows; later drafts
-- stay available in revision history, without changing decisions or publication.
DO $patch$DECLARE d text;old text;BEGIN
 d:=pg_get_functiondef('public.eva_document_review_display_rows(text)'::regprocedure);
 old:=$old$x->>'stage'<>'RETURNED'$old$;
 IF position(old IN d)=0 THEN RAISE EXCEPTION 'Review display baseline changed';END IF;
 d:=replace(d,old,$new$x->>'stage' NOT IN ('RETURNED','APPROVAL','PUBLICATION')$new$);
 EXECUTE d;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
