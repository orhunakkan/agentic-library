-- handoffs: what one request hands to a later request of the same reader, which may reach another app process (#154).
-- Before, each process kept these in memory, so behind a proxy with two processes the later request could miss them:
--   article-fetch: an article page fetched for its preview, waiting to be saved, with the pictures the preview may
--     load (src/server/articles/pending.ts); 30 minutes, the reader's 10 newest;
--   book-search: the ISBN and the years of the works an Open Library search found, waiting for Apply to save them on
--     the book (src/server/book-details/actions.ts); an hour, the reader's newest.
-- `token` is what the browser sends back; `id` orders a reader's rows, newest last. The hourly sweep deletes rows over
-- an hour old, and they go with the account.
--
-- Rolling back is safe: the table is new, and the previous release keeps these in memory and never reads it.
create table handoffs (
  id bigint generated always as identity primary key,
  token uuid not null unique default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  kind text not null check (kind in ('article-fetch', 'book-search')),
  value jsonb not null,
  at timestamptz not null default now()
);

create index handoffs_user_kind_idx on handoffs (user_id, kind, id);
create index handoffs_at_idx on handoffs (at);
