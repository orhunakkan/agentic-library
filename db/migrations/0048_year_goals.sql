-- Yearly reading goals: beside the daily minutes in reading_goals, a number of books to finish and of hours to read
-- and listen in one calendar year. Additive only: one table. Deleting the user deletes its rows.
--
-- reading_year_goals: a reader's goal for one calendar year, in their time zone: books to finish, hours to read and
-- listen, or both. A year without a row has no goal. Clearing both deletes the row. Past years keep theirs.
create table reading_year_goals (
  user_id bigint not null references users (id) on delete cascade,
  year smallint not null check (year between 2000 and 2200),
  books smallint check (books between 1 and 1000),
  hours smallint check (hours between 1 and 5000),
  set_at timestamptz not null default now(),
  primary key (user_id, year),
  check (books is not null or hours is not null)
);
