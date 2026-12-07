-- Text direction for imported books. page_progression is what an EPUB's spine said (page-progression-direction) when
-- the book was imported, kept for vertical Japanese and Chinese text later; nothing edits it. text_direction is the
-- direction the import found (src/shared/content/direction.ts, importDirection) or the reader chose on the book's
-- page. Null means the language's own direction, so the books already here need no backfill: a right-to-left
-- language reads right to left from this release on. Additive only: two nullable columns. Rolling back is safe: the
-- previous release reads every book left to right, as it did.
alter table user_books
  -- The EPUB spine's page-progression-direction, as found at import. Kept for vertical text later; never edited.
  add column page_progression text check (page_progression in ('ltr', 'rtl')),
  -- The direction the import found or the reader chose. Null means the language's own direction.
  add column text_direction text check (text_direction in ('ltr', 'rtl'));
