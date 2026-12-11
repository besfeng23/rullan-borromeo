-- After current_sessions and private_document_capacity. Run before staging.
BEGIN;
SET LOCAL lock_timeout='5s';

-- No foreign key to provider sessions. Logout must never be blocked by a lease.
-- A new lease is required for a transfer begun before this upgrade.
ALTER TABLE calibugan_portal.document_object_leases ADD COLUMN IF NOT EXISTS owner_session_id uuid;
ALTER TABLE calibugan_portal.document_object_leases ALTER COLUMN owner_session_id
 SET DEFAULT (auth.jwt()->>'session_id')::uuid;

CREATE OR REPLACE FUNCTION calibugan_portal.document_actor_lease_active(l calibugan_portal.document_object_leases) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(calibugan_portal.document_actor_active(l.scope,l.actor_id)
  AND l.owner_factor_binding=calibugan_portal.document_actor_factor_binding(l.actor_id)
  AND calibugan_portal.current_session_for(l.actor_id,l.owner_session_id,'aal2')
  AND (l.actor_id=l.owner_id OR EXISTS(SELECT 1 FROM calibugan_portal.matter_grants g
    WHERE g.scope=l.scope AND g.case_id=l.case_id AND g.member_id=l.actor_id AND g.role='lawyer' AND g.revoked_at IS NULL)),false)
$$;
CREATE OR REPLACE FUNCTION calibugan_portal.can_document_machine(wanted text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT calibugan_portal.verified_account()
 AND coalesce(auth.jwt()->>'aal','')='aal1'
 AND calibugan_portal.document_principal_ready(auth.uid(),wanted)
 AND NOT EXISTS(SELECT 1 FROM auth.mfa_factors WHERE user_id=auth.uid() AND status='verified')
$$;
REVOKE ALL ON FUNCTION calibugan_portal.document_actor_lease_active(calibugan_portal.document_object_leases),
 calibugan_portal.can_document_machine(text) FROM PUBLIC,anon,authenticated;
COMMIT;
