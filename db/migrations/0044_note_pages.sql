-- Note pages: a note holds up to 50 A4 pages, one row each, in `position` order from 0. `page` is the page as JSON,
-- checked by src/shared/notes/format.ts before it is stored, as `notes.page` was. A save sends one page, so the 4 MB
-- request limit still fits it. The note's `revision` now counts saves of any of its pages and changes to its page
-- list, so a save based on an older revision is still refused. The 50 pages a note and 2,000 pages an account are
-- counted in code under the user-row lock. The unique position is checked at commit, so a reorder can move positions
-- through each other inside one transaction. Deleting a note deletes its pages.
--
-- Every existing note becomes a one-page note: its page is copied to position 0, and its revision and dates stay as
-- they were. `notes.page` is kept, nullable and no longer read or written, so the previous release keeps working while
-- the deploy switches over; a later migration copies any note still without a page and drops it. Additive only: one
-- table, its rows copied from `notes`, and one column made nullable.
create table note_pages (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references notes (id) on delete cascade,
  position integer not null check (position >= 0),
  page jsonb not null,
  constraint note_pages_position_key unique (note_id, position) deferrable initially deferred
);
insert into note_pages (note_id, position, page) select id, 0, page from notes;
alter table notes alter column page drop not null;
