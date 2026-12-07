-- Read aloud on the reader's OpenAI key and on their own endpoint (src/server/speech/). The endpoint gains the speech
-- model it is asked for and the voices it offers, which the reader saves with it, or Folio reads once from a
-- Kokoro-FastAPI server's /audio/voices. OpenAI's voices are a fixed list in the code, so nothing is stored for them.
--
-- speech_usage gains other_characters: characters read aloud on the reader's OpenAI key or own endpoint. `characters`
-- stays ElevenLabs' alone, for its cost line on the API keys page; the hourly limit counts both.
--
-- Rolling back is safe. Every change is a new column with a default, which the previous release neither reads nor
-- writes: its inserts into ai_endpoints and speech_usage name their columns, so the defaults fill the new ones. No
-- existing row changes.
alter table ai_endpoints add column speech_model text check (char_length(speech_model) between 1 and 200);
alter table ai_endpoints add column speech_voices text[] not null default '{}'
  check (cardinality(speech_voices) <= 50);
alter table speech_usage add column other_characters integer not null default 0 check (other_characters >= 0);
