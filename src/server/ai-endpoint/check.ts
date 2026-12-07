import '@tanstack/react-start/server-only'
import { ENDPOINT_VOICE } from '../../shared/read-aloud/cloud.ts'
import { readCapped } from '../json-body.ts'
import { BlockedAddress, type BlockedReason } from './guarded-fetch.ts'

/**
 * What checking an endpoint found: it answered its model list, naming the saved model or not (some servers don't list
 * every model they run, so that still saves); it refused the key; it couldn't be reached; or this server won't call it.
 */
export type EndpointCheck =
  | { result: 'listed' | 'unlisted' | 'rejected' | 'unreachable' }
  | { result: 'blocked'; reason: BlockedReason }

const CHECK_TIMEOUT_MS = 15_000
/** OpenRouter's list, with every model's description, is a few hundred kilobytes; a longer one isn't read. */
const MAX_LIST_BYTES = 4 * 1024 * 1024

function lists(value: unknown, model: string): boolean {
  if (typeof value !== 'object' || value === null || !('data' in value) || !Array.isArray(value.data)) return false
  return value.data.some(
    (entry: unknown) => typeof entry === 'object' && entry !== null && 'id' in entry && entry.id === model,
  )
}

async function listed(response: Response, model: string): Promise<boolean> {
  const bytes = await readCapped(response, MAX_LIST_BYTES)
  if (!bytes) return false
  try {
    return lists(JSON.parse(bytes.toString('utf8')) as unknown, model)
  } catch {
    return false
  }
}

/**
 * Checks a reader's endpoint by asking for its model list, `GET <base>/models`, with the key as a bearer token when
 * there is one. 200 is valid, 401 and 403 refuse the key, and anything else is unreachable.
 */
export async function checkEndpoint(
  baseUrl: string,
  key: string | null,
  model: string,
  doFetch: typeof fetch,
): Promise<EndpointCheck> {
  let response: Response
  try {
    response = await doFetch(`${baseUrl}/models`, {
      headers: { accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
  } catch (error) {
    return error instanceof BlockedAddress ? { result: 'blocked', reason: error.reason } : { result: 'unreachable' }
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {})
    return { result: response.status === 401 || response.status === 403 ? 'rejected' : 'unreachable' }
  }
  return { result: (await listed(response, model)) ? 'listed' : 'unlisted' }
}

/** The most voices read aloud keeps from an endpoint, as ai_endpoints.speech_voices allows. */
export const MAX_SPEECH_VOICES = 50
/** Kokoro-FastAPI lists some sixty voices by name; a longer list isn't read. */
const MAX_VOICES_BYTES = 256 * 1024

/**
 * The voices a speech server lists at `GET <base>/audio/voices`, as Kokoro-FastAPI answers it: `{ "voices": [...] }`.
 * Keeps the first 50 names a voice may have, once each, or answers null when the server lists none it can use.
 */
export async function listSpeechVoices(
  baseUrl: string,
  key: string | null,
  doFetch: typeof fetch,
): Promise<string[] | null> {
  try {
    const response = await doFetch(`${baseUrl}/audio/voices`, {
      headers: { accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const bytes = await readCapped(response, MAX_VOICES_BYTES)
    const body: unknown = bytes ? JSON.parse(bytes.toString('utf8')) : null
    const listed = typeof body === 'object' && body !== null && 'voices' in body ? body.voices : null
    if (!Array.isArray(listed)) return null
    const voices = new Set(listed.filter((v): v is string => typeof v === 'string' && ENDPOINT_VOICE.test(v)))
    return voices.size > 0 ? [...voices].slice(0, MAX_SPEECH_VOICES) : null
  } catch {
    return null
  }
}
