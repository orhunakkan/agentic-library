-- Series for private books: the series' name as the reader or the book's metadata gives it, and the book's number
-- in it, which may be fractional (Calibre writes 1.5 for a novella between books 1 and 2). A number needs a name.
-- Articles have none. Additive only: two nullable columns and two checks.
alter table user_books add column series text check (char_length(series) between 1 and 200);
alter table user_books add column series_number numeric(6, 2) check (series_number >= 0);
alter table user_books add constraint user_books_series_number_needs_series
  check (series_number is null or series is not null);
alter table user_books add constraint user_books_article_no_series
  check (article_url is null or series is null) not valid;
alter table user_books validate constraint user_books_article_no_series;
