-- Smart shelves: a shelf with rules lists the books that match them, worked out when the library is shown, and has no
-- shelf_books rows of its own (src/server/shelves/store.ts refuses one). rules is checked by parseSmartRules
-- (src/shared/shelves/smart-rules.ts) before it is stored, so the keys can change there. A smart shelf counts against
-- the same 50 shelves. Rolling back is safe: the previous release reads a smart shelf as an empty shelf.
-- Additive only: one nullable column.
alter table shelves add column rules jsonb
  check (rules is null or (jsonb_typeof(rules) = 'object' and octet_length(rules::text) <= 2000));
