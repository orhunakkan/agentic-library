-- Study guides (#197): the guide Ask writes from the quiz questions a reader still misses in a book, so it outlives the
-- conversation it was written in. One per reader and book, replaced when it is written again. A row is about exactly one
-- book: a catalogue book (book_slug) or one of the reader's private books (user_book_id), never both. Deleting the book's
-- quiz results deletes its guide in code (src/server/quizzes/store.ts); deleting the private book or the user, here.
--
-- Additive only: a new table the previous release never reads, so rolling back is safe.
create table study_guides (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  -- The reader's page it was written up to, as quiz_results holds one.
  chapter text check (char_length(chapter) between 1 and 200),
  page integer not null check (page between 1 and 100000),
  -- The answer as the panel shows it, with a marker where each citation goes.
  body text not null check (char_length(body) between 1 and 20000),
  -- The pages it cites: { pageHref, label, citedText }, as parseCitations checks them (src/shared/ask/thread.ts).
  citations jsonb not null default '[]' check (jsonb_typeof(citations) = 'array'),
  created_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
create unique index study_guides_user_slug_idx on study_guides (user_id, book_slug) where book_slug is not null;
create unique index study_guides_user_book_idx on study_guides (user_id, user_book_id) where user_book_id is not null;
-- For the cascade when a private book is deleted.
create index study_guides_book_idx on study_guides (user_book_id) where user_book_id is not null;
