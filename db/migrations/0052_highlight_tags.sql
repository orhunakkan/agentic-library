-- Tags on highlights: up to ten one-word labels a reader gives a highlight, to gather the ones about one theme across
-- books. The shape of each tag (one word, lower case, at most 32 characters) is checked in code
-- (src/shared/highlights/tags.ts); the table checks only how many. No index: every query that reads tags is already
-- narrowed to one reader, and a reader has at most 10,000 highlights. Existing highlights get none. Rolling back is
-- safe: the previous release never reads the column, and its inserts get the default.
alter table highlights
  add column tags text[] not null default '{}' check (cardinality(tags) <= 10);
