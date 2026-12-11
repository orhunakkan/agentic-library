-- An index on login_attempts' successes alone, by username and time (#159). Each sign-in looks up the username's last
-- success, and past the per-username ceiling whether the address's network signed in to it in the last 30 days.
-- Without it, both walk every failure the username has, which anyone can add to; with it, only its successes.
--
-- Rolling back is safe: the previous release never relies on the index, and only pays for keeping it up to date.
create index login_attempts_succeeded_idx on login_attempts (username, at) where succeeded;
