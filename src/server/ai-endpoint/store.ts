import '@tanstack/react-start/server-only'
import type { Db } from '../db.ts'

/** A reader's own OpenAI-compatible endpoint. Its optional key is sealed in api_keys, under `compatible`. */
export interface AiEndpoint {
  /** As the reader's provider documents it, without a trailing slash, such as http://localhost:11434/v1. */
  baseUrl: string
  model: string
  /** The model's context size, which the book is fitted to. */
  contextTokens: number
  /** The model read aloud asks for at /audio/speech, or null when the endpoint isn't used for speech. */
  speechModel: string | null
  /** The voices read aloud offers from it, at most 50. */
  speechVoices: string[]
  createdAt: Date
  updatedAt: Date
}

export const DEFAULT_CONTEXT_TOKENS = 32_000
export const MIN_CONTEXT_TOKENS = 4_000
export const MAX_CONTEXT_TOKENS = 2_000_000

interface EndpointRow {
  base_url: string
  model: string
  context_tokens: number
  speech_model: string | null
  speech_voices: string[]
  created_at: Date
  updated_at: Date
}

export async function getEndpoint(db: Db, userId: number): Promise<AiEndpoint | null> {
  const [row] = await db<EndpointRow[]>`
    select base_url, model, context_tokens, speech_model, speech_voices, created_at, updated_at
    from ai_endpoints where user_id = ${userId}`
  return row
    ? {
        baseUrl: row.base_url,
        model: row.model,
        contextTokens: row.context_tokens,
        speechModel: row.speech_model,
        speechVoices: row.speech_voices,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    : null
}

export async function saveEndpoint(
  db: Db,
  userId: number,
  endpoint: Pick<AiEndpoint, 'baseUrl' | 'model' | 'contextTokens'> &
    Partial<Pick<AiEndpoint, 'speechModel' | 'speechVoices'>>,
): Promise<void> {
  const speechModel = endpoint.speechModel ?? null
  const speechVoices = speechModel ? (endpoint.speechVoices ?? []) : []
  await db`
    insert into ai_endpoints (user_id, base_url, model, context_tokens, speech_model, speech_voices)
    values (
      ${userId}, ${endpoint.baseUrl}, ${endpoint.model}, ${endpoint.contextTokens}, ${speechModel},
      ${speechVoices}::text[]
    )
    on conflict (user_id) do update set
      base_url = excluded.base_url, model = excluded.model, context_tokens = excluded.context_tokens,
      speech_model = excluded.speech_model, speech_voices = excluded.speech_voices, updated_at = now()`
}

/**
 * Deletes the reader's endpoint and its key, and puts their model back to the default if the endpoint was chosen, in
 * one statement. Answers the base URL it deleted, or null when there was none.
 */
export async function deleteEndpoint(db: Db, userId: number): Promise<{ baseUrl: string } | null> {
  const [row] = await db<{ base_url: string }[]>`
    with gone as (delete from ai_endpoints where user_id = ${userId} returning base_url),
      key as (delete from api_keys where user_id = ${userId} and provider = 'compatible'),
      chosen as (update users set ai_model = null where id = ${userId} and ai_model = 'compatible')
    select base_url from gone`
  return row ? { baseUrl: row.base_url } : null
}
