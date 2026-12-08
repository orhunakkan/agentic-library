-- The daily review of highlights (#94, src/server/daily-review/store.ts): each day a few of the reader's highlights,
-- spread across their books, come back on the Daily review page, scheduled with the flashcards' FSRS scheduler
-- (src/server/flashcards/fsrs.ts). The flashcard tables don't change.
--
-- highlight_reviews holds a highlight's place in the review: its FSRS state as JSON, as flashcards keep theirs (the
-- server checks it on every read), when it is next due, when it was last shown, and whether the reader chose not to
-- see it again. No row means it was never shown. A review goes with its highlight, and so with the highlight's book
-- and the reader's account.
--
-- daily_review_picks holds the highlights picked for the reader's day, in their own time zone, so the set stays the
-- same across reloads and devices that day, and which of them are done. One row per reader, replaced the next day.
--
-- users.daily_review_size is how many highlights a day: null is the default (5), and 0 turns the review off.
--
-- Rolling back is safe: the previous release reads none of it.

-- A highlight's place in the daily review: its FSRS state, as flashcards keep theirs, when it is next due, when it
-- was last shown, and whether the reader chose not to see it again. No row: never shown yet.
create table highlight_reviews (
  highlight_id uuid primary key references highlights (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  fsrs jsonb not null,
  due_at timestamptz not null,
  reviewed_at timestamptz not null,
  retired_at timestamptz
);
create index highlight_reviews_user_due_idx on highlight_reviews (user_id, due_at) where retired_at is null;

-- The highlights picked for the reader's day, so the set stays the same across reloads and devices that day.
create table daily_review_picks (
  user_id bigint primary key references users (id) on delete cascade,
  day date not null,
  highlight_ids uuid[] not null check (cardinality(highlight_ids) <= 15),
  done_ids uuid[] not null default '{}'
);

-- How many highlights a day: null is the default (5), 0 turns the review off.
alter table users add column daily_review_size smallint check (daily_review_size between 0 and 15);
