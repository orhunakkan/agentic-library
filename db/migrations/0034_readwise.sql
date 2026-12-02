-- Readwise access tokens, saved like the AI keys so Folio can send a reader's highlights to Readwise. Widening the
-- provider check is safe to roll back: the previous release reads and writes only 'anthropic', 'elevenlabs' and
-- 'openai' rows, and lists keys by provider, so a 'readwise' row is left alone. No existing row changes.
alter table api_keys drop constraint api_keys_provider_check,
  add constraint api_keys_provider_check check (provider in ('anthropic', 'elevenlabs', 'openai', 'readwise'));
