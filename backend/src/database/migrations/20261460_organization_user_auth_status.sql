BEGIN;
SET LOCAL lock_timeout='5s';

-- Return authentication timestamps only for identities linked to this organization.
CREATE FUNCTION public.organization_user_auth_status(p_organization text)
RETURNS TABLE ("userId" text, "invitedAt" timestamptz, "confirmedAt" timestamptz, "lastSignInAt" timestamptz, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT m.user_id::text, a.invited_at, a.email_confirmed_at, a.last_sign_in_at,
  CASE
   WHEN a.id IS NULL OR a.deleted_at IS NOT NULL OR a.email IS NULL THEN 'UNAVAILABLE'
   WHEN a.banned_until > now() THEN 'BLOCKED'
   WHEN a.email_confirmed_at IS NOT NULL THEN 'CONFIRMED'
   WHEN a.invited_at IS NOT NULL AND a.last_sign_in_at IS NULL THEN 'PENDING'
   ELSE 'UNCONFIRMED'
  END
 FROM public.organization_members m
 JOIN public.organizations o ON o.id=m.organization_id AND o.deleted_at IS NULL
 JOIN public.roles r ON r.id=m.role_id AND r.organization_id=m.organization_id AND r.scope='organization'
 LEFT JOIN auth.users a ON a.id=m.user_id AND a.deleted_at IS NULL
 WHERE m.organization_id=p_organization;
$$;
REVOKE ALL ON FUNCTION public.organization_user_auth_status(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.organization_user_auth_status(text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
