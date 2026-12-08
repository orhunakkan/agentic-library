-- A reader's journal of a book: one book note (their notes on the book as a whole) and dated journal entries, both
-- private to the reader. A row is about exactly one book: a catalogue book (book_slug) or one of the reader's private
-- books (user_book_id), never both, as book_ratings are. A catalogue slug the catalogue no longer has is kept, so a
-- removed book keeps its journal. Deleting the private book deletes its note and entries, and deleting the user deletes
-- all of theirs. One note per reader and book: a partial unique index for each kind, which saving again updates
-- (on conflict … where), so each index names user_id as onBookConflict's target does. Entries are capped per book and
-- per reader in code (src/shared/book-journal/limits.ts), as highlights are.
-- Additive only, so rolling back is safe: the previous release reads neither table.

create table book_notes (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
create unique index book_notes_user_slug_idx on book_notes (user_id, book_slug) where book_slug is not null;
create unique index book_notes_user_book_idx on book_notes (user_id, user_book_id) where user_book_id is not null;
-- For the cascade when a private book is deleted.
create index book_notes_user_book_id_idx on book_notes (user_book_id) where user_book_id is not null;

create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  -- The day the entry is about, in the reader's own calendar. Today when they don't choose one.
  day date not null,
  body text not null check (char_length(body) between 1 and 10000),
  -- 'mine': written by the reader. 'ask': an answer from Ask the book, saved with its question.
  source text not null default 'mine' check (source in ('mine', 'ask')),
  question text check (char_length(question) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null)),
  check (source = 'ask' or question is null)
);
create index journal_entries_user_slug_idx on journal_entries (user_id, book_slug, day desc) where book_slug is not null;
create index journal_entries_user_book_idx on journal_entries (user_book_id, day desc) where user_book_id is not null;
-- For the reader's own count under insertCapped's lock, the Journal page's list of books, the export and the cascade
-- when the user is deleted, which filter on user_id across both kinds of book.
create index journal_entries_user_idx on journal_entries (user_id, updated_at desc);
