-- Single sign-on through OpenID Connect (src/server/oidc/): a way to sign in beside the password and passkeys, off
-- unless OIDC_ISSUER is set.
--
-- A user_identities row links one account to one identity at a provider: the provider's issuer URL and the subject
-- (sub) it gives the account, which together never change, and the email address the provider shared when the
-- identity was linked, kept only to show on the account page. One identity belongs to one account, and an account has
-- at most one identity per provider. Nothing else from the provider is kept: no tokens, no provider session. Deleting
-- the user deletes their identities.
--
-- An oidc_states row is one sign-in, link or confirmation Folio sent to the provider: only the SHA-256 of its state,
-- what it is for, the user it was made for (link and confirm only), the PKCE code verifier and the nonce the callback
-- checks the provider's answer against, where to go afterwards, the IP, and when it expires (10 minutes). It is used
-- once (used_at). Rows older than an hour are swept in code whenever a state is made and after each sign-in; deleting
-- the user deletes theirs.
--
-- Additive only: two tables the previous release never reads, so rolling back is safe.

create table user_identities (
  id bigint generated always as identity primary key,
  user_id bigint not null references users (id) on delete cascade,
  issuer text not null check (char_length(issuer) between 1 and 500),
  subject text not null check (char_length(subject) between 1 and 255),
  -- For display only; never used to find the account.
  email text check (char_length(email) <= 320),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique (issuer, subject),
  unique (user_id, issuer)
);

create table oidc_states (
  -- SHA-256 of the state; the state itself is only in the reader's cookie and the provider's redirect.
  state_hash bytea primary key,
  intent text not null check (intent in ('sign-in', 'link', 'confirm')),
  user_id bigint references users (id) on delete cascade,
  code_verifier text not null,
  nonce text not null,
  next text not null check (char_length(next) between 1 and 1000),
  ip inet,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  check ((intent = 'sign-in') = (user_id is null))
);
create index oidc_states_ip_created_idx on oidc_states (ip, created_at);
-- For the cascade when a user is deleted.
create index oidc_states_user_id_idx on oidc_states (user_id) where user_id is not null;
