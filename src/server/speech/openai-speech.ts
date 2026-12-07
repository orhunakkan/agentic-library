import '@tanstack/react-start/server-only'
import OpenAI from 'openai'
import type { SpeakErrorCode } from '../../shared/read-aloud/cloud.ts'
import { BlockedAddress } from '../ai-endpoint/guarded-fetch.ts'
import type { SpeechResult } from './elevenlabs.ts'

export interface SpeechWith {
  model: string
  voice: string
  text: string
}

/**
 * A 400 that says the voice or the model is missing: Kokoro-FastAPI says "Voice 'x' not found", OpenAI sets `param`.
 * The word alone isn't enough, as a server's message may echo the sentence, and a gone voice is forgotten.
 */
const NAMES_VOICE =
  /\b(voice|model)\b[^.]{0,60}?\b(not found|does not exist|doesn['’]t exist|not available|not supported)\b|\b(unknown|invalid|unsupported) (voice|model)\b/i

/**
 * A failure of OpenAI's speech, or an endpoint's, as read aloud reports it. It reads the status and the error's code
 * and param, and the message only to tell whether it names the voice: the message can echo the text, so it is never
 * passed on.
 */
export function speechErrorCode(error: unknown): SpeakErrorCode {
  if (error instanceof BlockedAddress || error instanceof OpenAI.APIConnectionError) return 'unreachable'
  if (!(error instanceof OpenAI.APIError)) return 'failed'
  const { status } = error
  if (status === 401 || status === 403) return 'key_rejected'
  if (status === 429)
    return error.code === 'insufficient_quota' || error.type === 'insufficient_quota' ? 'no_credits' : 'busy'
  if (status === 503) return 'busy'
  if (status === 404) return 'voice_gone'
  if (status === 400 && (error.param === 'voice' || error.param === 'model' || NAMES_VOICE.test(error.message)))
    return 'voice_gone'
  return 'failed'
}

/**
 * Speaks `text` through an OpenAI client, OpenAI's own or one for the reader's endpoint, at `/audio/speech`. It
 * answers the MP3 as base64, with no word timings, since that route gives none.
 */
export async function synthesizeWith(client: OpenAI, job: SpeechWith, signal: AbortSignal): Promise<SpeechResult> {
  try {
    const response = await client.audio.speech.create(
      { model: job.model, voice: job.voice, input: job.text, response_format: 'mp3' },
      /** Once: the SDK's retries would outlast the player's 30-second start watchdog, and read aloud retries busy itself. */
      { signal, maxRetries: 0 },
    )
    const audio = Buffer.from(await response.arrayBuffer())
    if (audio.length === 0) return { ok: false, status: response.status, code: 'failed' }
    return { ok: true, audio: audio.toString('base64'), alignment: null }
  } catch (error) {
    return {
      ok: false,
      status: error instanceof OpenAI.APIError ? (error.status ?? 0) : 0,
      code: speechErrorCode(error),
    }
  }
}
