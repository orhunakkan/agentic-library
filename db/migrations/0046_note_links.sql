-- Note links: where a reader's handwritten note is attached in a book, one row per attached note. A note is attached
-- to a page of a catalogue book (book_slug) or of one of the reader's private books (user_book_id), never both, and
-- found again as a bookmark or a highlight is: by the page it was made on, the offsets in that page's text (UTF-16
-- units) and the words themselves with a little text either side, so a re-import that moves the page breaks still
-- finds it. `kind` 'page' keeps the page's opening words, as a bookmark does; 'passage' keeps a copy of the passage of
-- the highlight the note was made from, so the note keeps its page if the highlight is deleted.
--
-- A note has at most one link (the key), a highlight at most one note (the unique index), and a page any number.
-- Deleting the note or the user deletes the link. Deleting the private book deletes the link and leaves the note,
-- unattached. Deleting the highlight only clears highlight_id. The 1,000 notes a reader may keep bound the links, so
-- there is no cap of its own. Additive only: one table and three indexes.
create table note_links (
  note_id uuid primary key references notes (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  book_slug text check (char_length(book_slug) between 1 and 200),
  user_book_id uuid references user_books (id) on delete cascade,
  -- 'page': the page's opening words, as a bookmark. 'passage': a highlight's passage, copied when the note was made.
  kind text not null check (kind in ('page', 'passage')),
  highlight_id uuid references highlights (id) on delete set null,
  -- Chapter books: the chapter's slug and the screen page (1-based). Paged books: null and the printed page.
  chapter text check (char_length(chapter) between 1 and 200),
  page integer not null check (page between 1 and 100000),
  start_offset integer not null check (start_offset >= 0),
  end_offset integer not null check (end_offset >= start_offset),
  exact text not null check (char_length(exact) <= 4000),
  prefix text not null default '' check (char_length(prefix) <= 32),
  suffix text not null default '' check (char_length(suffix) <= 32),
  created_at timestamptz not null default now(),
  check ((book_slug is null) <> (user_book_id is null))
);
create unique index note_links_highlight_idx on note_links (highlight_id) where highlight_id is not null;
create index note_links_user_slug_idx on note_links (user_id, book_slug) where book_slug is not null;
create index note_links_user_book_idx on note_links (user_book_id) where user_book_id is not null;
