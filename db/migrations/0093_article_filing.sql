-- Filing new articles on the shelves suggested for them (#202). file_articles is off for every account, existing and new,
-- and is only ever on while summarise_articles is, as the suggestions come with the summary.
--
-- filed_by_model marks a book that was put on a shelf by the reader's AI model and not by the reader, so the article's
-- card can say so and take it off again. Additive only: the previous release's inserts get the defaults, and rolling
-- back is safe.
alter table users add column file_articles boolean not null default false;
alter table shelf_books add column filed_by_model boolean not null default false;
