-- Reading status: where a signed-in reader stands with each book (to read, reading, finished or did not finish), and
-- a log of each time they finished one, so a re-read counts. These two tables become the one source of "finished":
-- the automatic finish, the Stats page, the public API's finishedAt and the account export all read and write them.
-- A catalogue book (book_slug) or one of the user's private books (user_book_id), never both. Deleting the user or the
-- private book deletes the rows.
--
-- Every finished_books row is copied: the book becomes Finished, with one read on the day it was finished.
-- finished_books itself is kept, no longer read or written; a later migration drops it. Rolling back is safe: the
-- previous release reads finished_books, which keeps every finish up to the deploy and misses only those after it.
-- Additive only: two tables, their rows copied from finished_books, and a comment.

-- book_status: where a signed-in reader stands with one book, one row per reader and book. A book with no row and no
-- reading or listening place has no status; with a place, it counts as reading (src/shared/reading-status/status.ts).
-- did_not_finish keeps where the reader stopped, copied from their reading place: the chapter's slug and the screen
-- page, or a null chapter and the printed page, as reading_places stores them.
create table book_status (
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  status text not null check (status in ('to_read', 'reading', 'finished', 'did_not_finish')),
  stopped_chapter text check (char_length(stopped_chapter) between 1 and 200),
  stopped_page integer check (stopped_page between 1 and 100000),
  changed_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null)),
  check (stopped_page is not null or stopped_chapter is null),
  check (status = 'did_not_finish' or stopped_page is null)
);
create unique index book_status_user_slug_idx on book_status (user_id, book_slug) where book_slug is not null;
create unique index book_status_user_book_idx on book_status (user_id, user_book_id) where user_book_id is not null;
-- For the cascade when a private book is deleted.
create index book_status_book_idx on book_status (user_book_id) where user_book_id is not null;

-- book_reads: each time the reader finished a book, so a re-read counts again. The newest is the book's finish date.
-- At most 100 a book, counted in code under the user-row lock (src/server/reading-status/store.ts).
create table book_reads (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  finished_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
create index book_reads_user_finished_idx on book_reads (user_id, finished_at desc);
-- For the cascade when a private book is deleted.
create index book_reads_book_idx on book_reads (user_book_id) where user_book_id is not null;

-- Every finished book becomes Finished, with one read on the day it was finished.
insert into book_status (user_id, book_slug, user_book_id, status, changed_at)
  select user_id, book_slug, user_book_id, 'finished', finished_at from finished_books;
insert into book_reads (user_id, book_slug, user_book_id, finished_at)
  select user_id, book_slug, user_book_id, finished_at from finished_books;
comment on table finished_books is
  'Superseded by book_status and book_reads: no longer read or written. A later migration drops it.';
