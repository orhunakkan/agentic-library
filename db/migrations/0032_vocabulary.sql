-- Vocabulary: each word a reader looks up in the dictionary, with the sentence and page it was first looked up on and
-- the definition the lookup card showed. A word belongs to a catalogue book (book_slug) or one of the user's private
-- books (user_book_id), never both, and is kept once per book: term_key is the term lower-cased in the book's
-- language, and looking it up again adds to lookups. A word may have a flashcard made from it. Deleting the user or
-- the private book deletes its words; deleting the card only clears card_id.
--
-- Additive only: a new table and a column with a default. The previous release never reads either, so rolling back
-- is safe.
create table vocabulary_words (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  -- Chapter books: the chapter's slug and the screen page (1-based). Paged books: null and the printed page.
  chapter text check (char_length(chapter) between 1 and 200),
  page integer not null check (page between 1 and 100000),
  term text not null check (char_length(term) between 1 and 60),
  -- Lower-casing can lengthen a term (an İ outside Turkish becomes i and a combining dot), so the key has more room.
  term_key text not null check (char_length(term_key) between 1 and 120),
  lemma text check (char_length(lemma) between 1 and 60),
  -- The dictionary entry's language code, which may differ from the book's.
  language text not null check (char_length(language) between 1 and 35),
  sentence text check (char_length(sentence) between 1 and 1000),
  definition text not null check (char_length(definition) between 1 and 500),
  card_id uuid references flashcards (id) on delete set null,
  lookups integer not null default 1 check (lookups >= 1),
  created_at timestamptz not null default now(),
  last_looked_up_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
-- One entry per word and book, so looking a word up again finds the entry it already is.
create unique index vocabulary_words_user_slug_key_idx on vocabulary_words (user_id, book_slug, term_key)
  where book_slug is not null;
create unique index vocabulary_words_user_book_key_idx on vocabulary_words (user_id, user_book_id, term_key)
  where user_book_id is not null;
-- For the cascade when a private book is deleted.
create index vocabulary_words_user_book_idx on vocabulary_words (user_book_id) where user_book_id is not null;
-- For the cascade, the set null, when a card is deleted.
create index vocabulary_words_card_idx on vocabulary_words (card_id) where card_id is not null;

-- Whether lookups are saved to the reader's words; on unless the reader turns it off on the Words page.
alter table users add column save_words boolean not null default true;
