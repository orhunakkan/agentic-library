-- Transcripts of readers' audiobooks: what was said and when, so a separately paired ebook's sentences can be marked
-- as the narrator reads. A transcript belongs to the audiobook. Its pieces are planned when the reader starts it, each
-- a stretch of one audio file, and are sent one at a time in the background to the operator's transcription server or
-- to OpenAI on the reader's key; the reader can stop it, go on and delete it. `lease` is the process working on it now.
-- A piece's three lists hold its words and their times, which count from the start of its audio file, as the clips'
-- do. `matched` of `sentences` is how much of the paired ebook was found in it, null until that was tried. The clips
-- made from a transcript are `aligned`, to tell them from a narrated EPUB's own, which nothing here changes. Deleting
-- the audiobook, or a file of it, deletes its transcript. Not in the account export, as the audio isn't either.
-- Additive only: two tables and one column with a default. Rolling back is safe: the previous release reads the clips as
-- it does today.
create table audio_transcripts (
  book_id uuid primary key references user_books (id) on delete cascade,
  source text not null check (source in ('server', 'openai')),
  model text not null check (char_length(model) between 1 and 200),
  -- The book's two-letter language, or null when it has none, which the model then detects.
  language text check (language ~ '^[a-z]{2}$'),
  state text not null default 'waiting' check (state in ('waiting', 'stopped', 'failed', 'done')),
  -- Why the last try failed, or the job did.
  problem text check (char_length(problem) <= 40),
  -- The tries that failed in a row since a piece was last stored.
  attempts smallint not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease uuid,
  leased_until timestamptz,
  matched integer,
  sentences integer,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index audio_transcripts_due_idx on audio_transcripts (next_attempt_at) where state = 'waiting';

create table audio_transcript_pieces (
  book_id uuid not null references audio_transcripts (book_id) on delete cascade,
  seq integer not null check (seq >= 0),
  file_n integer not null,
  start_ms integer not null check (start_ms >= 0),
  end_ms integer not null check (end_ms > start_ms),
  done_at timestamptz,
  words text[] not null default '{}',
  starts_ms integer[] not null default '{}',
  ends_ms integer[] not null default '{}',
  primary key (book_id, seq),
  foreign key (book_id, file_n) references user_book_audio_files (book_id, n) on delete cascade,
  check (cardinality(words) = cardinality(starts_ms) and cardinality(words) = cardinality(ends_ms))
);
-- For the cascade from a file.
create index audio_transcript_pieces_file_idx on audio_transcript_pieces (book_id, file_n);

alter table user_book_overlay_clips add column aligned boolean not null default false;
