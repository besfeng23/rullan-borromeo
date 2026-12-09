BEGIN;
-- Disable onboarding endpoints without erasing consent/audit history, changing
-- existing memberships, recalling releases or modifying provider credentials.
REVOKE ALL ON FUNCTION
 public.calibugan_portal_invitation_check(text,text,boolean),
 public.calibugan_portal_invitation_create(text,uuid,text,text,uuid,boolean),
 public.calibugan_portal_invitation_list(text,uuid),
 public.calibugan_portal_invitation_revoke(text,uuid,boolean),
 public.calibugan_portal_invitation_accept(text,text,boolean),
 public.calibugan_portal_finish_begin(text,text,text),
 public.calibugan_portal_finish_claim(text),
 calibugan_portal.invitation_valid(uuid),
 calibugan_portal.invitation_create(text,uuid,text,text,uuid,boolean),
 calibugan_portal.invitation_list(text,uuid),
 calibugan_portal.invitation_revoke(text,uuid,boolean),
 calibugan_portal.invitation_accept(text,text,boolean),
 calibugan_portal.finish_begin(text,text,text),
 calibugan_portal.finish_claim(text)
 FROM PUBLIC,anon,authenticated;
COMMIT;
