-- Access token scopes (src/server/access-tokens/): what a token may do. 'read' reaches the read endpoints (GET /api/me,
-- the token list and /api/v1/); 'write' reaches those and the writes too (the shelves). A token whose scope doesn't
-- cover an endpoint gets 403 insufficient_scope (RFC 6750). The cookie has no scope: it reaches everything.
--
-- Every token made before this migration could already write shelves, so they become 'write' and the scripts that use
-- them keep working: the column is added with that default, which fills the existing rows, and then the default
-- becomes 'read', the least access, for every token made after it.
--
-- Additive only: one column.

alter table access_tokens
  add column scope text not null default 'write' check (scope in ('read', 'write'));
alter table access_tokens alter column scope set default 'read';
