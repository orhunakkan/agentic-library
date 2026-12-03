-- X-Ray (#49): the people, places and terms a model found in each chapter of a book, built on the reader's own key and
-- kept per reader. A row is one chapter's entries, for a catalogue book (book_slug) or one of the user's private books
-- (user_book_id), never both. text_hash is the SHA-256, in hex, of the text that was sent, so a chapter whose text
-- has since changed is built again. to_page is null for a whole chapter, or the book page index a build of the
-- reader's current chapter stopped at. Deleting the user or the private book deletes its rows.
--
-- Additive only: a new table the previous release never reads, so rolling back is safe.
create table xray_chapters (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  chapter_index integer not null check (chapter_index >= 0),
  to_page integer check (to_page >= 0),
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  model text not null check (char_length(model) between 1 and 200),
  -- The chapter's entries, as parseChapterEntries keeps them (src/server/xray/parse.ts).
  entries jsonb not null check (jsonb_typeof(entries) = 'array'),
  input_tokens integer not null check (input_tokens >= 0),
  output_tokens integer not null check (output_tokens >= 0),
  created_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
-- One row per chapter and book, so building a chapter again replaces its row.
create unique index xray_chapters_user_slug_chapter_idx on xray_chapters (user_id, book_slug, chapter_index)
  where book_slug is not null;
create unique index xray_chapters_user_book_chapter_idx on xray_chapters (user_id, user_book_id, chapter_index)
  where user_book_id is not null;
-- For the cascade when a private book is deleted.
create index xray_chapters_user_book_idx on xray_chapters (user_book_id) where user_book_id is not null;
