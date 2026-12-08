-- E-reader keys sign KOReader's progress sync in (#97). KOReader's sync plugin sends x-auth-key = md5(password), never
-- the password, so a key made from now on also stores SHA-256 of the MD5 hex of the whole key (src/server/opds/keys.ts,
-- findSyncKey). Keys made before this have none and work only for OPDS; the account page marks them "OPDS only".
--
-- Additive only, so rolling back is safe: the previous release ignores the column.
alter table opds_keys add column sync_hash bytea unique check (octet_length(sync_hash) = 32);
