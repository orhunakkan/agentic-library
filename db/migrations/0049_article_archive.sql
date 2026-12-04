-- Archived articles: when the reader archived a saved article, or null while it's in their inbox. Only an article
-- can be archived. Archiving keeps everything the article has (highlights, notes, place) and still counts against
-- the account's article limit; only Delete removes it. Additive only: one nullable column and a check.
alter table user_books add column archived_at timestamptz;
alter table user_books add constraint user_books_archived_article
  check (archived_at is null or article_url is not null) not valid;
alter table user_books validate constraint user_books_archived_article;
