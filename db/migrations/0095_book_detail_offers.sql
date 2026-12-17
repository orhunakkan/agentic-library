-- Looking new books up by title and author (#204). look_up_titles is off for every account, existing and new, as a title
-- can be private, and nothing is sent by it until a reader turns it on.
--
-- A match found that way is kept in book_detail_offers until the reader says whether it is their book: one row a book,
-- with what the match would add, so saying yes asks no site again. Once answered the row stays, without its description
-- and cover, so the book isn't offered a match again. Additive only: the previous release reads none of it, and rolling
-- back is safe.
alter table users add column look_up_titles boolean not null default false;
create table book_detail_offers (
  book_id uuid primary key references user_books (id) on delete cascade,
  source text not null check (char_length(source) between 1 and 20),
  url text not null check (char_length(url) between 1 and 500),
  work text check (work ~ '^OL[0-9]{1,12}W$'),
  title text not null check (char_length(title) between 1 and 300),
  author text check (char_length(author) between 1 and 200),
  description text check (char_length(description) between 1 and 4000),
  published_year integer check (published_year between 1 and 2100),
  series text check (char_length(series) between 1 and 200),
  series_number numeric(6, 2) check (series_number >= 0),
  cover bytea check (octet_length(cover) between 1 and 524288),
  cover_type text check (cover_type in ('image/jpeg', 'image/png')),
  cover_width integer,
  cover_height integer,
  cover_sha256 text,
  offered_at timestamptz not null default now(),
  answered_at timestamptz
);
