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
-- An identical current publication is not another approval task. Changed
-- reports and unpublished approvals stay actionable; originals stay immutable.
DO $patch$DECLARE d text;old text;BEGIN
 d:=pg_get_functiondef('public.eva_document_review_rows(text)'::regprocedure);
 old:=$old$WHERE v.organization_id=p_org AND ($old$;
 IF position(old IN d)=0 THEN RAISE EXCEPTION 'Review rows baseline changed';END IF;
 d:=replace(d,old,$new$WHERE v.organization_id=p_org
 AND NOT (e.state IN ('INCOMPLETE','READY_FOR_REVIEW') AND EXISTS(
  SELECT 1 FROM public.eva_closing_publications pub
  JOIN public.eva_assisted_closing_versions approved ON approved.organization_id=pub.organization_id AND approved.customer_id=pub.customer_id AND approved.id=pub.closing_id AND approved.payload_hash=pub.source_hash
  WHERE pub.organization_id=p_org AND pub.customer_id=v.customer_id AND approved.month=v.month AND approved.version<v.version
  AND approved.payload_hash=v.payload_hash AND approved.report=v.report
  AND (SELECT state FROM public.eva_assisted_closing_events a WHERE a.organization_id=p_org AND a.closing_id=approved.id ORDER BY sequence DESC LIMIT 1)='APPROVED'
  AND (SELECT state FROM public.eva_closing_publication_events pe WHERE pe.organization_id=p_org AND pe.publication_id=pub.id ORDER BY sequence DESC LIMIT 1)='PUBLISHED'
  AND NOT EXISTS(SELECT 1 FROM public.eva_assisted_closing_versions newer WHERE newer.organization_id=p_org AND newer.customer_id=v.customer_id AND newer.month=v.month AND newer.version>approved.version AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(newer.report->'unitIds') nu WHERE approved.report->'unitIds' ? nu) AND (SELECT state FROM public.eva_assisted_closing_events a WHERE a.organization_id=p_org AND a.closing_id=newer.id ORDER BY sequence DESC LIMIT 1)='APPROVED')
 )) AND ($new$);
 EXECUTE d;
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
