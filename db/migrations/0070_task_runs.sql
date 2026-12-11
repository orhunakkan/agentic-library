-- task_runs: when each of Folio's scheduled tasks (src/server/tasks/) last started, finished, succeeded and failed,
-- with the last failure's error, redacted, and how many runs and failures it has had. One row per task, written by
-- whichever process ran it; a Postgres advisory lock on the task's name keeps two processes from running it at once.
-- The System page reads it, so an admin can see a task that keeps failing or has stopped running.
--
-- Rolling back is safe: the table is new, and the previous release never reads it.
create table task_runs (
  name text primary key check (char_length(name) between 1 and 100),
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_succeeded_at timestamptz,
  last_failed_at timestamptz,
  last_error text check (char_length(last_error) <= 4000),
  runs integer not null default 0 check (runs >= 0),
  failures integer not null default 0 check (failures >= 0)
);
