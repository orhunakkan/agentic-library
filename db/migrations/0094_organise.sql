-- Suggesting shelves for books and articles saved already, and tags for highlights (#203). Nothing is in either table
-- until a reader presses Start on their Organise page.
--
-- organise_runs is a reader's last run: run_id while one goes on, held by the process working on it until leased_until;
-- the model and address the reader was told would answer; how many items it took and has looked at; and why it waits, if
-- it does. An item is one book, article or highlight to ask the reader's model about, and then the shelves or tags it
-- named. 'failed' is one whose answer couldn't be read. 'settled' is one with nothing left to suggest: its row stays, so
-- the next run goes on to others and doesn't send it again. Items go after 30 days. Additive only: the previous release
-- reads neither table, and rolling back is safe.
create table organise_runs (
  user_id bigint primary key references users (id) on delete cascade,
  run_id uuid,
  leased_until timestamptz,
  answers text not null check (char_length(answers) between 1 and 1000),
  total integer not null check (total >= 0),
  done integer not null default 0 check (done >= 0),
  problem text check (char_length(problem) <= 40),
  retry_at timestamptz
);
create table organise_items (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  user_book_id uuid unique references user_books (id) on delete cascade,
  highlight_id uuid unique references highlights (id) on delete cascade,
  state text not null default 'waiting' check (state in ('waiting', 'proposed', 'failed', 'settled')),
  names text[] not null default '{}' check (cardinality(names) <= 5),
  created_at timestamptz not null default now(),
  check (num_nonnulls(user_book_id, highlight_id) = 1)
);
create index organise_items_user_idx on organise_items (user_id);
