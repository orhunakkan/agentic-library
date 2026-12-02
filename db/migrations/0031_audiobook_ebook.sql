-- Audiobook and ebook pairs: a reader's audiobook may name one of their own ebooks as its text, so each book's page
-- links to the other and the ebook's page can play the recording. The pair is a column on the audiobook. Its foreign
-- key runs over (id, user_id), so Postgres refuses a pair across two readers whatever the code does. Deleting the ebook
-- unpairs the audiobook; deleting the audiobook deletes its row and the pair with it. One audiobook per ebook. That the
-- ebook is a ready text book and not an article is checked in code (src/server/audiobooks/pairing.ts), under the
-- user-row lock, as a check can't see the other row.
--
-- Additive only: one nullable column, one unique key over columns that are already unique together, one foreign key,
-- one check and one partial index. Every row the previous release writes has a null ebook_id and passes them all.

-- One key over both columns, so the pair's foreign key can require the same reader.
alter table user_books add constraint user_books_id_user_key unique (id, user_id);
-- On an audiobook: the reader's own ebook it is paired with, or null.
alter table user_books add column ebook_id uuid;
alter table user_books add constraint user_books_ebook_fk
  foreign key (ebook_id, user_id) references user_books (id, user_id) on delete set null (ebook_id);
alter table user_books add constraint user_books_ebook_on_audio
  check (ebook_id is null or (format = 'audio' and ebook_id <> id));
-- One audiobook per ebook.
create unique index user_books_ebook_idx on user_books (ebook_id) where ebook_id is not null;
