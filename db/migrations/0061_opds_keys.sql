-- E-reader keys (src/server/opds/keys.ts): how an e-reader app such as KOReader or Thorium signs in to the OPDS
-- catalogue at /opds, with HTTP Basic: the reader's username, and a key they made on the account page as the password.
-- A row is one key. Only the SHA-256 of the whole key (`folio_ek_` + 43 base64url characters) is stored, never the key.
-- It has a name the reader chose, and reaches only the catalogue: the reader's own books and articles, and their EPUBs.
-- A key has no fixed lifetime. It ends when the reader revokes it, after 180 days without use (counted from
-- last_used_at, null until its first use, or created_at), and with the sessions wherever those end (endUserAccess).
-- A reader has at most 5.
--
-- Deleting the user deletes their keys (cascade). Code also deletes them: when found idle, by the sweep after each
-- sign-in, on revoking one, and in endUserAccess.
--
-- Additive only: one table.

create table opds_keys (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  key_hash bytea not null unique check (octet_length(key_hash) = 32),
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index opds_keys_user_id_idx on opds_keys (user_id);
