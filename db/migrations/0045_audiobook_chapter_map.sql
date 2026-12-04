-- Read-along by chapter: each audio chapter of an audiobook paired with an ebook names the ebook chapter it is read
-- in, so the reader can switch between listening and reading at chapter boundaries. src/server/audiobooks/pairing.ts
-- matches the chapters when the audiobook is paired, clears them when it is unpaired, and the reader may change them.
-- The matches are read only through the pair (user_books.ebook_id), so those left behind when the ebook is deleted
-- are never used, and pairing again writes fresh ones. Every row the previous release writes has a null ebook_chapter
-- and passes its check.
--
-- Additive only: one nullable column.

-- The ebook chapter (user_book_chapters.position) each audio chapter is read in, for an audiobook paired with an
-- ebook (user_books.ebook_id); null when it isn't in the ebook, or the audiobook isn't paired.
alter table user_book_audio_chapters add column ebook_chapter integer check (ebook_chapter between 0 and 999);
