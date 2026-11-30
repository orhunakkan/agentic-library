-- Notes: a reader's handwritten pages, one A4 page each, drawn with a pen or mouse on the Notes pages. `page` is the
-- whole page as JSON (src/shared/notes/format.ts checks its shape and limits before it is stored). A null title shows
-- the creation date. `revision` counts the page's saves, so a save based on an older revision is refused instead of
-- overwriting a newer page from another tab or device. The 1,000 notes a reader may keep are counted in code under the
-- user-row lock. Deleting the user deletes their notes. Additive only: one table, one index and one nullable column.
create table notes (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  title text check (char_length(title) between 1 and 100),
  page jsonb not null,
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- For the list, newest-updated first, and the count per reader.
create index notes_user_updated_idx on notes (user_id, updated_at desc);
-- The page colour notes are drawn on, for every note of the account: 'light' or 'dark', or null for Auto, which follows
-- the site theme on whichever device shows the note.
alter table users add column notes_page_color text check (notes_page_color in ('light', 'dark'));
