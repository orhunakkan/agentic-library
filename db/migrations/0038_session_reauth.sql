-- Confirming with single sign-on (src/server/oidc/flow.ts): an account with no password confirms a change, such as
-- deleting itself, by signing in again at its provider. sessions.reauthenticated_at is when the session last did so.
-- A password check before a change accepts it for 5 minutes, once: the check clears it.
--
-- Backwards-compatible: a new nullable column, which the previous release never reads.
alter table sessions add column reauthenticated_at timestamptz;
