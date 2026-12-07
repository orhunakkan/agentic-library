-- A counting session now names its book, when it started, and the words read through in it, for the Stats page's
-- time by book, sessions and reading speed. Rows from before have no book, no start and no words. Deleting a private
-- book clears its id and keeps the time, so the day totals never change; a catalogue book's slug stays.
-- Additive only, so rolling back is safe: the previous release writes none of these columns and reads none of them.
alter table reading_time
  add column book_slug text check (char_length(book_slug) between 1 and 200),
  add column user_book_id uuid references user_books (id) on delete set null,
  add column started_at timestamptz,
  add column words integer not null default 0 check (words between 0 and 1000000),
  add column word_seconds integer not null default 0 check (word_seconds between 0 and 14400),
  add constraint reading_time_one_book check (book_slug is null or user_book_id is null);
create index reading_time_user_book_idx on reading_time (user_book_id) where user_book_id is not null;
create index reading_time_user_started_idx on reading_time (user_id, started_at desc) where started_at is not null;
