-- Vertical text for imported books (#201). True when the reader chose "Vertical, right to left" on the book's page. A
-- Japanese, Chinese or Korean book whose pages turn right to left (page_progression, 0055) is vertical without it
-- (src/shared/content/direction.ts, isVertical), so the books already here need no backfill. A column of its own, as the
-- previous release refuses a text_direction it doesn't know.
--
-- Additive only: the previous release never reads it, and shows these books horizontally, as it did.
alter table user_books add column vertical boolean not null default false;
