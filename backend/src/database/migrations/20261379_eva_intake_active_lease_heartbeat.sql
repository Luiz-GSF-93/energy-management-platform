BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='30s';
-- Renew only a current worker-owned lease. Business transitions retain their
-- actor/delegation/source checks. No source or financial value is changed.
CREATE FUNCTION public.eva_intake_lease_heartbeat(p_id uuid,p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET statement_timeout='5s' AS $$
BEGIN
 UPDATE public.eva_automatic_intakes SET lease_until=clock_timestamp()+interval '5 minutes'
 WHERE id=p_id AND lease_token=p_token AND lease_until>clock_timestamp()
 AND state IN('RECOGNIZING','OCR_QUEUED','OCR_POLLING','LINKING','WAITING_OCR','AWAITING_SOURCES','PROPOSAL_READY','PREPARING','INTERPRETING');
 IF NOT FOUND THEN RAISE EXCEPTION 'Active intake lease unavailable' USING ERRCODE='40001';END IF;
 RETURN jsonb_build_object('alive',true);
END$$;
REVOKE ALL ON FUNCTION public.eva_intake_lease_heartbeat(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.eva_intake_lease_heartbeat(uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';COMMIT;
