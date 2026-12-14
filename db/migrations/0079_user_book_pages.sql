-- Full-text search across a reader's own books and articles (#172): each screen page's text, as plain text, with its
-- search index. `storeChapter` writes a chapter's rows as it stores the chapter; books imported before this have none,
-- and the 'search index' task indexes them, as SQL can't fold accents the way the server does.
--
-- Rolling back is safe: this is a new table, which the previous release never reads.
create table user_book_pages (
  book_id uuid not null,
  position integer not null,
  page integer not null check (page >= 1),
  -- The page's text, as htmlTextBlocks gives it, blocks joined by a blank line: for snippets and for Ask.
  body text not null,
  -- to_tsvector('simple', foldText(body)), written by the server.
  search tsvector not null,
  primary key (book_id, position, page),
  foreign key (book_id, position) references user_book_chapters (book_id, position) on delete cascade
);
create index user_book_pages_search_idx on user_book_pages using gin (search);
