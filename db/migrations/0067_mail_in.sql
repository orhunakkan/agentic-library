-- Email to Folio: a reader's private address, and the mail sent to it that waits for their browser to save it. The
-- address is <token>@<MAIL_IN_DOMAIN>; a reader has at most one (the key), and a new one replaces the old, which stops
-- working at once. The server's mail route posts each message to /mail/in, which keeps it here as one newsletter row
-- (its HTML) or one row per attached book file (its bytes), until the reader saves or discards it, or 30 days pass.
-- A message delivered twice is kept once: the unique index on its Message-ID and file name. Capped at 20 MiB a file,
-- and, in code, 25 items and 100 MiB a reader. Deleting the user deletes both. Additive only: two new tables. Rolling
-- back is safe, as the previous release never reads them.
create table mail_addresses (
  user_id bigint primary key references users (id) on delete cascade,
  -- The address's local part: 26 characters of base32, 128 random bits.
  token text not null unique check (token ~ '^[a-z2-7]{26}$'),
  created_at timestamptz not null default now()
);

create table mail_items (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  message_id text not null check (char_length(message_id) between 1 and 998),
  kind text not null check (kind in ('newsletter', 'file')),
  subject text not null check (char_length(subject) <= 500),
  sender_name text not null default '' check (char_length(sender_name) <= 200),
  sender_address text not null default '' check (char_length(sender_address) <= 320),
  html text check (char_length(html) <= 2097152),
  file_name text check (char_length(file_name) between 1 and 255),
  file bytea,
  bytes integer not null check (bytes between 0 and 20971520),
  received_at timestamptz not null default now(),
  check ((kind = 'newsletter') = (html is not null)),
  check ((kind = 'file') = (file is not null and file_name is not null))
);
create index mail_items_user_idx on mail_items (user_id, received_at);
create unique index mail_items_once_idx on mail_items (user_id, message_id, coalesce(file_name, ''));
