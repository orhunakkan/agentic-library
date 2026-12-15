-- A listening bookmark's optional note, as a highlight's (0004_highlights.sql). Additive only: the previous release
-- names its columns, never reads this one, and rolling back is safe.
alter table audio_bookmarks add column note text check (char_length(note) between 1 and 5000);
