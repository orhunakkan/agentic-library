-- The read-only auditor role (#147): an auditor may look at every account, the activity and the system's state, and
-- change nothing. What each role may do is the app's to say (src/shared/permissions.ts); this check only keeps the
-- names.
--
-- Rolling back is safe. The previous release compares a role with 'admin', so it treats an auditor as a member: they
-- keep their own library and lose the Users page. No existing row changes here, but with OIDC_ADMIN_GROUPS set the
-- previous release makes an auditor a member at their next single sign-on, and records it.
alter table users drop constraint users_role_check,
  add constraint users_role_check check (role in ('admin', 'auditor', 'member'));
