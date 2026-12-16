-- Webhooks (#191): addresses a reader adds, each sent a signed JSON POST when a highlight changes or an article is saved.
--
-- webhooks holds each address, the events it takes and its signing secret, sealed with the KEK as api_keys are. The five
-- a reader may keep are counted in code under the user-row lock (MAX_WEBHOOKS in src/shared/webhooks/contract.ts).
-- paused stops sending until the reader resumes it: 'failing' after a delivery's last try, 'gone' after a 410, 'full'
-- with too many events waiting, 'reset' when the account's password was reset.
--
-- webhook_deliveries is the queue, and what the Webhooks page lists: one row per event and webhook, written in the same
-- transaction as the change. It holds ids only (subject is the highlight's or article's, book its slug); what is sent is
-- read when it is sent. leased_until keeps two processes from sending a row twice. The hourly sweep deletes a row seven
-- days after it is done.
--
-- Additive: the previous release never reads the tables. Rolling back leaves them in place and sends nothing.
create table webhooks (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  url text not null check (char_length(url) between 1 and 500),
  events text[] not null check (cardinality(events) between 1 and 4),
  ciphertext bytea not null,
  iv bytea not null,
  auth_tag bytea not null,
  kek_id smallint not null,
  created_at timestamptz not null default now(),
  paused text check (paused in ('failing', 'gone', 'full', 'reset')),
  last_success_at timestamptz
);
create index webhooks_user_idx on webhooks (user_id);

create table webhook_deliveries (
  id bigint generated always as identity primary key,
  webhook_id uuid not null references webhooks (id) on delete cascade,
  message_id uuid not null unique default gen_random_uuid(),
  event text not null check (event in
    ('highlight.created', 'highlight.updated', 'highlight.deleted', 'article.saved', 'ping')),
  subject text not null,
  book text,
  occurred_at timestamptz not null default now(),
  attempts smallint not null default 0,
  next_attempt_at timestamptz not null default now(),
  leased_until timestamptz,
  done text check (done in ('delivered', 'failed', 'skipped')),
  done_at timestamptz,
  last_status integer,
  last_problem text check (char_length(last_problem) <= 40)
);
-- What waits for each webhook, soonest due first.
create index webhook_deliveries_due_idx on webhook_deliveries (webhook_id, next_attempt_at, id) where done is null;
-- A webhook's newest deliveries, for its page, and its rows when it is removed.
create index webhook_deliveries_webhook_idx on webhook_deliveries (webhook_id, id);
