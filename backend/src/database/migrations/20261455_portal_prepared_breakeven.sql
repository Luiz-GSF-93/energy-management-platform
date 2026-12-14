BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Requeue older financial projections so the new indicator arrives from the
-- background worker. Existing publication versions and other views are untouched.
UPDATE public.portal_prepared_views
SET state='RETRY',next_attempt=now(),lease=NULL,lease_until=NULL
WHERE kind='financial' AND state='READY' AND NOT (payload ? 'breakeven');

COMMIT;
