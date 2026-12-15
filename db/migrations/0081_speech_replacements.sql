-- Pronunciation: words or phrases a reader wants read aloud differently, by every voice. An empty `say` says
-- nothing. Unique per reader ignoring case; the 200 a reader may keep are counted in code under the user-row lock
-- (MAX_REPLACEMENTS in src/shared/read-aloud/replacements.ts). Deleting the user deletes theirs. Additive only: one
-- new table. Rolling back is safe: the previous release never reads it.
create table speech_replacements (
  id uuid primary key default gen_random_uuid(),
  user_id bigint not null references users (id) on delete cascade,
  phrase text not null check (char_length(phrase) between 1 and 100),
  say text not null check (char_length(say) <= 100),
  created_at timestamptz not null default now()
);
create unique index speech_replacements_user_phrase_idx on speech_replacements (user_id, lower(phrase));
