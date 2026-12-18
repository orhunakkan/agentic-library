-- The site's requests by the hour, for the System page (#207): how many the app answered, how many failed with a 5xx
-- and how many took over a second to start answering. Each process adds its own counts to the hour's row about once a
-- minute, and only while it has traffic, so the totals survive a restart and add up across processes. No path, account
-- or address. The sweeps delete rows over 31 days old. Additive only: the previous release never reads it, and rolling
-- back is safe.
create table request_hours (
  hour timestamptz primary key,
  requests bigint not null default 0 check (requests >= 0),
  errors bigint not null default 0 check (errors >= 0),
  slow bigint not null default 0 check (slow >= 0)
);
