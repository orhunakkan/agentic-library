-- Gemini keys for Ask, Translate, X-Ray, notes, article summaries and Organise. Widening the provider check is safe to
-- roll back: the previous release reads and writes only 'anthropic', 'compatible', 'elevenlabs', 'openai' and
-- 'readwise' rows, and lists keys by provider, so a 'gemini' row is left alone. It reads a Gemini model in
-- users.ai_model as an unknown model, which means the default. No existing row changes.
alter table api_keys drop constraint api_keys_provider_check,
  add constraint api_keys_provider_check
    check (provider in ('anthropic', 'compatible', 'elevenlabs', 'gemini', 'openai', 'readwise'));
