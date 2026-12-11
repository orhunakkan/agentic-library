-- Whether a waiting item's sender passed DMARC, by the Authentication-Results of the receiving server Folio trusts
-- (#161). Items already waiting were never checked, so they start unverified, as a message with no result does.
--
-- Rolling back is safe: the previous release never reads the column, and its inserts leave it false.
alter table mail_items add column sender_verified boolean not null default false;
