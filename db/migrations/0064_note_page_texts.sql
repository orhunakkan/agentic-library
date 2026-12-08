-- Note page texts: the text a reader's own AI model read from a note page's handwriting, kept beside the page when the
-- reader asks for it, never on a save. One row a page, keyed by the page's id, so the text follows the page when pages
-- move and is deleted with the page or its note. `page_md5` is md5(note_pages.page::text) as it was when the page was
-- read: the text is out of date once they differ, so nothing on the save path has to touch this table. `model` is the
-- model that read it. Up to 5,000 characters a page, which also bounds what a search of a reader's notes reads.
--
-- Additive only: one new table. Rolling back is safe, as the previous release never reads it.
create table note_page_texts (
  page_id uuid primary key references note_pages (id) on delete cascade,
  text text not null check (char_length(text) <= 5000),
  -- md5(note_pages.page::text) when the page was read: the text is out of date once they differ.
  page_md5 text not null check (char_length(page_md5) = 32),
  model text not null check (char_length(model) between 1 and 200),
  read_at timestamptz not null default now()
);
