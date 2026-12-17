-- Page texts corrected by hand (#198): `text` stays the one text that search, the summary, cards, questions and the PDF
-- use, and `own_text` is what the reader last typed for the page, kept when a later read replaces `text`. The text is
-- the reader's own while the two are the same. `model` is null for a page the reader typed without any read.
--
-- Additive only: the previous release ignores the new columns, and its reads write `text` and `model` alone, so rolling
-- back loses nothing the reader typed.
alter table note_page_texts
  add column own_text text check (char_length(own_text) between 1 and 5000),
  add column own_at timestamptz,
  add constraint note_page_texts_own check ((own_text is null) = (own_at is null)),
  alter column model drop not null;
