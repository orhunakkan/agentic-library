-- pace_events: one row for each request a per-reader limit counts (src/server/pace.ts): public API reads, quote cards,
-- KOReader requests and failed sign-ins, Project Gutenberg searches and downloads, article and picture fetches, note
-- saves and repository views. Before, each process counted them in memory, so two processes behind one proxy would
-- each have allowed the full limit (#154). `key` is what the limit is counted by: the reader's id, an e-reader key's
-- id, or for failed KOReader sign-ins the address and username together (and the network alone, which caps the rows
-- one network can make). The hourly sweep deletes each row once it is out of its limit's window, an hour at most.
--
-- Rolling back is safe: the table is new, and the previous release counts in memory and never reads it.
create table pace_events (
  id bigint generated always as identity primary key,
  pacer text not null check (char_length(pacer) between 1 and 40),
  key text not null check (char_length(key) <= 400),
  at timestamptz not null default now()
);

create index pace_events_pacer_key_at_idx on pace_events (pacer, key, at);
create index pace_events_at_idx on pace_events (at);
