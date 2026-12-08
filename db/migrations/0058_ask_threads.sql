-- Ask conversations kept in a reader's account, and the setting that turns keeping them on. Nothing is kept until the
-- reader turns it on in Ask: keep_ask_history is off for every account, existing and new, so a reader who never chose
-- it has nothing stored, as the privacy page's "Folio doesn't log your questions or prompts" promises.
-- A conversation is about exactly one book: a catalogue book (book_slug) or one of the reader's private books
-- (user_book_id), never both, as book_notes are. The whole thread is one JSON value, checked by the same parser the
-- panel reads it with (src/shared/ask/thread.ts). Conversations are capped in code at 50 per book and 1,000 per reader
-- (src/server/ask-threads/store.ts): past them the least recently updated go. Deleting the private book deletes its
-- conversations, and deleting the user deletes all of theirs.
-- Additive only, so rolling back is safe: the previous release reads neither the table nor the column.

create table ask_threads (
  -- Chosen by the browser, so a conversation is saved under the same id from its first answer on.
  id uuid primary key,
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  -- The thread as src/shared/ask/thread.ts checks it: { v, wholeBook, turns, … }.
  thread jsonb not null check (jsonb_typeof(thread) = 'object'),
  turn_count integer not null check (turn_count between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
create index ask_threads_user_slug_idx on ask_threads (user_id, book_slug, updated_at desc)
  where book_slug is not null;
create index ask_threads_user_book_idx on ask_threads (user_id, user_book_id, updated_at desc)
  where user_book_id is not null;
create index ask_threads_user_updated_idx on ask_threads (user_id, updated_at);
-- For the cascade when a private book is deleted.
create index ask_threads_book_idx on ask_threads (user_book_id) where user_book_id is not null;

-- Whether Ask conversations are kept in the account; off until the reader turns it on in Ask. Every existing
-- account starts off too, so nothing is stored for a reader who hasn't chosen it.
alter table users add column keep_ask_history boolean not null default false;
