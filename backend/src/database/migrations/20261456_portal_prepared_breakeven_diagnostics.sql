BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Only refresh financial views containing the earlier indicator format.
UPDATE public.portal_prepared_views v
SET state='RETRY',next_attempt=now(),lease=NULL,lease_until=NULL
WHERE v.kind='financial' AND v.state='READY' AND EXISTS (
 SELECT 1 FROM jsonb_array_elements(
  CASE WHEN jsonb_typeof(v.payload->'breakeven')='array' THEN v.payload->'breakeven' ELSE '[]'::jsonb END
 ) item WHERE NOT (item ? 'status')
);

COMMIT;
