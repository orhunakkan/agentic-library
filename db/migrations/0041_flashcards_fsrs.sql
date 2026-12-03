-- Flashcards scheduled with FSRS (#48, src/server/flashcards/fsrs.ts) instead of Leitner boxes.
--
-- fsrs holds the scheduler's state for the card as JSON, as the fields differ between FSRS versions; the server checks
-- it on every read. Null means the card hasn't been reviewed since the switch, and its first state is seeded then from
-- its box. due_at stays a real column for the due queries, and stays right for every card, so the switch moves no
-- card's due date.
--
-- box is kept but no longer written. It is read only to seed fsrs for a card reviewed before the switch.
--
-- flashcard_reviews keeps each review: the grade (1 Again, 2 Hard, 3 Good, 4 Easy), when, and the scheduler's log of
-- it, for fitting FSRS weights to a reader's own history later. A review goes with its card, and so with the card's
-- book and the reader's account.
--
-- Rolling back is safe. The previous release reads box and due_at, and never reads fsrs or the new table. due_at is
-- right, and a card reviewed since the switch keeps the box it had, so the old schedule picks up from there.
alter table flashcards add column fsrs jsonb;
comment on column flashcards.box is 'The Leitner box before FSRS (#48): no longer written, read only to seed fsrs.';

create table flashcard_reviews (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references flashcards (id) on delete cascade,
  user_id bigint not null references users (id) on delete cascade,
  grade smallint not null check (grade between 1 and 4),
  reviewed_at timestamptz not null,
  revlog jsonb not null
);
create index flashcard_reviews_card_idx on flashcard_reviews (card_id);
