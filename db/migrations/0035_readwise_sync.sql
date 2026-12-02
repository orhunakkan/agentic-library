-- Readwise sync (src/server/readwise/): how far Folio has sent each reader's highlights to Readwise. A push sends the
-- highlights changed after the watermark (sent_through_at, sent_through_id), oldest first, and moves the watermark past
-- each batch Readwise accepts, so a push that fails or a server that restarts loses nothing: the next push starts
-- where the last one stopped. Sending a highlight again only updates it in Readwise, which knows it by its link.
--
-- The row is made by the first push and deleted with the reader's Readwise token, so saving a token again starts from
-- the beginning.
--
-- Additive only: a new table the previous release never reads, so rolling back is safe.
create table readwise_sync (
  user_id bigint primary key references users (id) on delete cascade,
  -- The (updated_at, id) of the last highlight Readwise accepted; null before the first.
  sent_through_at timestamptz,
  sent_through_id uuid,
  -- How many highlights Readwise has accepted so far, counting a re-sent one again.
  sent integer not null default 0 check (sent >= 0),
  -- A lease, so only one push runs per reader; a push that died holding it gives it up after 5 minutes.
  running_since timestamptz,
  -- Not before this, after Readwise answered 429 or was down.
  next_attempt_at timestamptz,
  -- Set when Readwise refused the token; saving a new one clears it.
  paused text check (paused in ('key_rejected')),
  -- Why the last push stopped early: Readwise asked Folio to slow down, or didn't answer.
  last_error text check (last_error in ('busy', 'unavailable')),
  last_sent_at timestamptz,
  check ((sent_through_at is null) = (sent_through_id is null))
);
