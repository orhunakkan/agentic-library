-- A reader's listening queue: the books and articles read aloud plays next, in order. A row is a catalogue book
-- (book_slug) or one of the reader's own text books (user_book_id), never both. `position` runs from 0 with no gaps,
-- renumbered on each change, and a reader keeps at most 200 rows (MAX_QUEUE in src/shared/listen-queue/limits.ts).
-- Deleting the user or the book deletes the row. Additive only: one new table. Rolling back is safe, as the previous
-- release never reads it.
create table listen_queue (
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  position integer not null check (position between 0 and 199),
  added_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
create unique index listen_queue_slug_idx on listen_queue (user_id, book_slug) where book_slug is not null;
create unique index listen_queue_user_book_idx on listen_queue (user_id, user_book_id) where user_book_id is not null;
create index listen_queue_user_idx on listen_queue (user_id, position);
-- For the cascade when a private book is deleted.
create index listen_queue_book_idx on listen_queue (user_book_id) where user_book_id is not null;
