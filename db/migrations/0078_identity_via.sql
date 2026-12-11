-- How each single sign-on identity was linked (#160): from the account page with the password ('account'), by a
-- verified email on a first sign-in ('email'), or by making the account at a first sign-in ('created'). An account that
-- may do more than a member never signs in through a link made by email, even one made while it was a member.
--
-- Links made before this are read from the activity log, which recorded how each was made. Single sign-on shipped in
-- December 2026, and the log keeps a year, so it still holds every link; one it didn't would count as 'account'.
--
-- Rolling back is safe: the previous release never reads the column, and its inserts take the default.
alter table user_identities
  add column via text not null default 'account' check (via in ('account', 'email', 'created'));

update user_identities i set via = 'email'
where exists (
  select 1 from audit_events e
  where e.event = 'identity.linked' and e.user_id = i.user_id
    and e.detail ->> 'issuer' = i.issuer and e.detail ->> 'via' = 'email');

update user_identities i set via = 'created'
where via = 'account' and exists (
  select 1 from audit_events e
  where e.event = 'user.created' and e.user_id = i.user_id
    and e.detail ->> 'via' = 'oidc' and e.detail ->> 'issuer' = i.issuer);
