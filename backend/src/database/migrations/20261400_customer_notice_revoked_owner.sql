BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- The Operations actor check signals revoked access with P2031. The notice
-- claim and start functions already block individual rows on SQLSTATE 42501.
-- Normalize this one authorization failure so it cannot stall the queue.
DO $migration$
DECLARE
  existing_definition text := pg_get_functiondef('public.assert_customer_notice_delivery(uuid)'::regprocedure);
  original_check constant text := ' PERFORM public.assert_customer_notice_actor(d.organization_id,p.owner_id);';
  guarded_check constant text := $check$ BEGIN
  PERFORM public.assert_customer_notice_actor(d.organization_id,p.owner_id);
 EXCEPTION WHEN SQLSTATE 'P2031' THEN
  RAISE EXCEPTION 'Notice owner no longer authorized' USING ERRCODE = '42501';
 END;$check$;
BEGIN
  IF position(guarded_check IN existing_definition) > 0 THEN
    RETURN;
  END IF;
  IF position(original_check IN existing_definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected customer notice authorization function';
  END IF;
  EXECUTE replace(existing_definition, original_check, guarded_check);
END;
$migration$;

COMMIT;
