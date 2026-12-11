-- outbound_turns: when the next request to a site Folio spaces its requests to may start, one row a site (#154): Open
-- Library, which asks for at most one request a second (three with a contact address), and Project Gutenberg, which
-- Folio keeps to one a second. Each process kept its own next start in memory, so two processes behind one proxy,
-- sharing one address, would have sent twice that. src/server/outbound-turns.ts takes a turn with one atomic update.
--
-- Rolling back is safe: the table is new, and the previous release keeps the next start in memory.
create table outbound_turns (
  service text primary key check (char_length(service) between 1 and 40),
  next_start timestamptz not null
);
