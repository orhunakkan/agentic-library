-- Feeds: the RSS, Atom and JSON feeds a reader follows, and the posts Folio found in them. Folio's server checks each
-- feed about once an hour (next_check_at), with the last answer's validators (etag, last_modified) so an unchanged
-- feed costs a 304. A failing feed waits longer each time (failures, problem) and is stopped after 14 failures in a
-- row, about ten days, or a 410 (stopped_at). polling_since is a lease: a process sets it when it takes the feed, so
-- two processes never poll one feed at once, and one that died holding it gives it up after ten minutes.
--
-- feed_items keeps each post once per feed (the guid key), so a post the reader saved or dismissed never comes back
-- as new. 'saved' points at the article the post became; deleting the article only clears article_id. A reader
-- follows at most 50 feeds and each feed keeps its newest 200 posts, both enforced by the app. Deleting the feed or
-- the user deletes its posts. Additive only: two tables and two indexes.
create table feeds (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  url text not null check (char_length(url) between 1 and 2000),
  site_url text check (char_length(site_url) between 1 and 2000),
  title text not null check (char_length(title) between 1 and 300),
  etag text check (char_length(etag) <= 500),
  last_modified text check (char_length(last_modified) <= 500),
  checked_at timestamptz,
  next_check_at timestamptz not null default now(),
  failures integer not null default 0 check (failures between 0 and 1000),
  problem text check (problem in ('blocked', 'page_not_found', 'refused', 'not_html', 'too_large',
    'too_many_redirects', 'unavailable', 'not_feed', 'unreadable')),
  stopped_at timestamptz,
  polling_since timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, url)
);
create index feeds_due_idx on feeds (next_check_at) where stopped_at is null;

create table feed_items (
  id uuid primary key default gen_random_uuid(),
  feed_id uuid not null references feeds (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  guid text not null check (char_length(guid) between 1 and 2000),
  url text check (char_length(url) between 1 and 2000),
  title text not null check (char_length(title) between 1 and 500),
  author text not null default '' check (char_length(author) <= 200),
  summary text not null default '' check (char_length(summary) <= 600),
  published_at timestamptz,
  found_at timestamptz not null default now(),
  state text not null default 'new' check (state in ('new', 'saved', 'dismissed')),
  article_id uuid references user_books (id) on delete set null,
  unique (feed_id, guid)
);
create index feed_items_new_idx on feed_items (user_id, found_at desc) where state = 'new';
