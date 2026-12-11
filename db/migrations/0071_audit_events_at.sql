-- An index on audit_events by time alone, for the Activity page (#149), which lists the newest events first, 100 a
-- page, often with no filter or only a range of days. Without it, that first page reads the whole table and sorts it;
-- with it, Postgres walks the index backwards and stops after 101 rows. The id breaks ties between events in one
-- microsecond, as the page's cursor does. The nightly sweep of events over 365 days old uses it too.
--
-- Rolling back is safe: the previous release never relies on the index, and only pays for keeping it up to date.
create index audit_events_at_id_idx on audit_events (at, id);
