-- Each reader's own OpenAI-compatible endpoint (src/server/ai-endpoint/): a base URL such as
-- https://openrouter.ai/api/v1 or http://localhost:11434/v1, the model to ask there, and that model's context size,
-- which Folio fits the book to. Its key, which is optional because a local model needs none, is sealed like the other
-- keys, in api_keys under the provider 'compatible'. The base URL and model aren't secrets.
--
-- Rolling back is safe. The new table is one the previous release never reads. Widening the provider check is safe
-- too: the previous release reads and writes only 'anthropic', 'elevenlabs', 'openai' and 'readwise' rows, and lists
-- keys by provider, so a 'compatible' row is left alone. It reads 'compatible' in users.ai_model as an unknown model,
-- which means the default. No existing row changes.
create table ai_endpoints (
  user_id bigint primary key references users (id) on delete cascade,
  base_url text not null check (char_length(base_url) between 1 and 500),
  model text not null check (char_length(model) between 1 and 200),
  context_tokens integer not null default 32000 check (context_tokens between 4000 and 2000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table api_keys drop constraint api_keys_provider_check,
  add constraint api_keys_provider_check
    check (provider in ('anthropic', 'compatible', 'elevenlabs', 'openai', 'readwise'));
