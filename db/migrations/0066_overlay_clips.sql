-- Read-along timings: each clip of a narrated EPUB's audio, with the text it narrates, and where that text was found
-- on the paired ebook's pages. They belong to the audiobook and are read only through its pair (user_books.ebook_id),
-- like the chapter map. A clip's `seq` is its place in the book's narration, from 0 with no gaps, as the importer sends
-- them in batches; `file_n`, `start_ms` and `end_ms` are the stretch of the audiobook's file that reads it. The place
-- is the ebook chapter's position, the page number in that chapter and the offsets in the page's text, the text
-- highlights count offsets in; it is found again each time the audiobook is paired or matched again. Deleting the
-- audiobook, or its file, deletes its clips; deleting the user deletes their books. Not in the account export, as the
-- audio files aren't either. Additive only: one new table. Rolling back is safe, as the previous release never reads
-- it.
create table user_book_overlay_clips (
  book_id uuid not null references user_books (id) on delete cascade,
  seq integer not null check (seq between 0 and 49999),
  file_n integer not null,
  start_ms integer not null check (start_ms >= 0),
  end_ms integer not null check (end_ms > start_ms),
  text text not null check (char_length(text) between 1 and 4000),
  -- Where the text is in the ebook; all null until found, or when it wasn't.
  ebook_chapter integer check (ebook_chapter between 0 and 999),
  page integer check (page between 1 and 100000),
  start_offset integer check (start_offset >= 0),
  end_offset integer,
  primary key (book_id, seq),
  foreign key (book_id, file_n) references user_book_audio_files (book_id, n) on delete cascade,
  check ((ebook_chapter is null) = (page is null) and (page is null) = (start_offset is null)
    and (start_offset is null) = (end_offset is null)),
  check (end_offset is null or end_offset > start_offset)
);
create index user_book_overlay_clips_place_idx on user_book_overlay_clips (book_id, ebook_chapter)
  where ebook_chapter is not null;
