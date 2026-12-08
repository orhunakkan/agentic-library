-- KOReader files (#97): the fingerprint of the file each EPUB or PDF private book was imported from, so KOReader's
-- progress sync (/koreader, src/server/koreader/) can find the book, and the last place KOReader sent for it. Folio
-- never keeps the file, so the browser computes both fingerprints at import, as KOReader does: partial_md5 is
-- KOReader's "Binary" document matching (an MD5 of 1 KiB samples), name_md5 its "Filename" matching (an MD5 of the
-- file's name). A reader can link a book imported before this by choosing its file again on the book's page.
--
-- A row is one book's file, and a book has at most one. ko_* hold the place KOReader last sent as it sent it, with
-- ko_at the server's time then; when reading_places.at isn't newer, KOReader gets that place back unchanged. Linking
-- again replaces the row. Deleting the book or the user deletes it (cascade).
--
-- Additive only: a new table the previous release never reads, so rolling back is safe.

create table koreader_files (
  user_book_id uuid primary key,
  user_id bigint not null references users (id) on delete cascade,
  partial_md5 text not null check (partial_md5 ~ '^[0-9a-f]{32}$'),
  name_md5 text not null check (name_md5 ~ '^[0-9a-f]{32}$'),
  format text not null check (format in ('epub', 'pdf')),
  -- EPUB: entry k is the 0-based position of the chapter that spine item k + 1 (KOReader's DocFragment[k + 1])
  -- starts in, or null when its text was dropped. Null for a PDF, or when the chapters no longer match the file.
  fragments integer[] check (cardinality(fragments) <= 5000),
  -- PDF: the file's page count, for KOReader's page-number places. Null for an EPUB.
  pdf_pages integer check (pdf_pages between 1 and 2000),
  linked_at timestamptz not null default now(),
  -- The last place KOReader sent for this book, kept so it gets its own place back to the word.
  ko_progress text check (char_length(ko_progress) <= 2000),
  ko_percentage double precision check (ko_percentage between 0 and 1),
  ko_device_id text check (char_length(ko_device_id) <= 100),
  ko_at timestamptz,
  foreign key (user_book_id, user_id) references user_books (id, user_id) on delete cascade
);
create index koreader_files_partial_idx on koreader_files (user_id, partial_md5);
create index koreader_files_name_idx on koreader_files (user_id, name_md5);
