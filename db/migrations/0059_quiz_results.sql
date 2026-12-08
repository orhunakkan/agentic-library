-- Quiz results (#93): each quiz a reader finishes in Ask, with the chapter it was on and every answer, so the panel can
-- show a score per chapter and quiz them again on what they missed. A row is about exactly one book: a catalogue book
-- (book_slug) or one of the reader's private books (user_book_id), never both. The id is chosen by the browser, so a
-- save tried again after a lost answer finds the row it already made. Results are capped in code at 200 per book and
-- 5,000 per reader (src/server/quizzes/store.ts): past them the oldest go. Deleting the private book deletes its
-- results, and deleting the user deletes all of theirs; deleting a quiz clears the link of any follow-up to it.
--
-- Additive only: a new table the previous release never reads, so rolling back is safe.
create table quiz_results (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  -- The reader's page when they asked for the quiz. Chapter books: the chapter's slug and the screen page (1-based).
  -- Paged books: null and the printed page.
  chapter text check (char_length(chapter) between 1 and 200),
  page integer not null check (page between 1 and 100000),
  -- The chapter that page is in, from 0, to group results.
  chapter_index integer not null check (chapter_index >= 0),
  span text not null check (span in ('chapter', 'two')),
  total smallint not null check (total between 1 and 10),
  correct smallint not null check (correct between 0 and 10 and correct <= total),
  -- Each question as asked, with the reader's choice: { question, choices, answer, picked, why }, as
  -- parseResultQuestions checks them (src/shared/quizzes/contract.ts).
  questions jsonb not null check (jsonb_typeof(questions) = 'array'),
  -- The quiz this one followed up, on what the reader missed in it.
  follow_up_of uuid references quiz_results (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
create index quiz_results_user_slug_idx on quiz_results (user_id, book_slug, created_at desc)
  where book_slug is not null;
create index quiz_results_user_book_idx on quiz_results (user_id, user_book_id, created_at desc)
  where user_book_id is not null;
create index quiz_results_user_created_idx on quiz_results (user_id, created_at);
-- For the cascade when a private book is deleted.
create index quiz_results_book_idx on quiz_results (user_book_id) where user_book_id is not null;
-- For the set null when a followed-up quiz is deleted.
create index quiz_results_follow_up_idx on quiz_results (follow_up_of) where follow_up_of is not null;
