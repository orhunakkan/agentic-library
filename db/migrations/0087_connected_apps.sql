-- Connected apps (#193): apps a reader lets in to the MCP server by signing in, as Claude is, with Folio as the OAuth
-- authorization server (src/server/oauth/).
--
-- connected_apps holds one row per approval: the app's client id, which is the https address of the document that
-- describes it, the name that document gave, and what the reader let it do. connected_at is null until the app redeems
-- its code; a row whose app never comes for it goes with the sweep. The 20 a reader may keep are counted in code under
-- the user-row lock (MAX_CONNECTED_APPS in src/server/oauth/store.ts).
--
-- oauth_tokens holds a connection's codes, access tokens and refresh tokens by SHA-256 alone. used_at marks a code or
-- refresh token that has been exchanged: the row stays until it expires, since seeing it again means it was stolen. The
-- hourly sweep deletes expired tokens, and then connections with none left.
--
-- oidc_states.next may now be as long as a consent address is, so signing in with single sign-on comes back to it.
--
-- Additive: the previous release never reads the tables, and writes shorter next values than the check allows. Rolling
-- back leaves them in place, and refuses the apps' tokens.
create table connected_apps (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  client_id text not null check (char_length(client_id) between 1 and 500),
  name text not null check (char_length(name) between 1 and 100),
  scope text not null check (scope in ('read', 'write')),
  created_at timestamptz not null default now(),
  connected_at timestamptz,
  last_used_at timestamptz
);
create index connected_apps_user_idx on connected_apps (user_id);

create table oauth_tokens (
  token_hash bytea primary key,
  app_id uuid not null references connected_apps (id) on delete cascade,
  kind text not null check (kind in ('code', 'access', 'refresh')),
  code_challenge text,
  redirect_uri text,
  expires_at timestamptz not null,
  used_at timestamptz,
  check ((kind = 'code') = (code_challenge is not null and redirect_uri is not null))
);
create index oauth_tokens_app_idx on oauth_tokens (app_id);

alter table oidc_states
  drop constraint oidc_states_next_check,
  add constraint oidc_states_next_check check (char_length(next) between 1 and 4000);
