-- Summaries of saved articles, written by the reader's own AI model (#189). summarise_articles is off for every account,
-- existing and new, so no article is sent anywhere until its reader turns it on.
--
-- On an article: its summary and the model that wrote it, the shelves the model suggested, and where the summary stands.
-- summary_state is 'pending' while one is to be written; 'failed', 'no_key' or 'limited' when it wasn't; and null when
-- there is nothing to show or do. summary_leased_until is held by the process writing it, so two never both do, and one
-- that stops lets go of it when the time passes. Additive only: the previous release reads none of these, and rolling
-- back is safe.
alter table users add column summarise_articles boolean not null default false;
alter table user_books
  add column summary text check (char_length(summary) between 1 and 1500),
  add column summary_model text check (char_length(summary_model) between 1 and 200),
  add column suggested_shelves text[] not null default '{}' check (cardinality(suggested_shelves) <= 5),
  add column summary_state text check (summary_state in ('pending', 'failed', 'no_key', 'limited')),
  add column summary_leased_until timestamptz;
