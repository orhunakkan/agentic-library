-- Two-step sign-in (#190): a password sign-in also needs a six-digit code from an authenticator app, or a recovery code,
-- for an account that turned it on.
--
-- totp_credentials is the app's secret, sealed with the KEK as api_keys are. confirmed_at is null while the reader is
-- still setting it up, and the hourly sweep deletes a setup an hour old. last_step is the 30-second step of the last
-- code used, so no code works twice. totp_recovery_codes holds the SHA-256 of each of the ten single-use codes, and
-- when it was used.
--
-- handoffs also takes 'sign-in-code': a sign-in whose password was right, waiting for its code
-- (src/server/totp/sign-in-code.ts).
--
-- login_attempts.wrong_code marks a failure that was a wrong code, so an emailed password reset, which clears the
-- username's other failures, leaves it counting.
--
-- Additive: the previous release never reads the tables or the column. Rolling back leaves them in place, and while it runs a
-- password alone signs in again.
create table totp_credentials (
  user_id bigint primary key references users (id) on delete cascade,
  ciphertext bytea not null,
  iv bytea not null,
  auth_tag bytea not null,
  kek_id smallint not null,
  confirmed_at timestamptz,
  last_step bigint,
  created_at timestamptz not null default now()
);

create table totp_recovery_codes (
  user_id bigint not null references users (id) on delete cascade,
  code_hash bytea not null,
  used_at timestamptz,
  primary key (user_id, code_hash)
);

alter table login_attempts add column wrong_code boolean not null default false;

alter table handoffs
  drop constraint handoffs_kind_check,
  add constraint handoffs_kind_check check (kind in ('article-fetch', 'book-search', 'sign-in-code'));
