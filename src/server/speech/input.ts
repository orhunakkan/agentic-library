import { isBookSlug } from '../../shared/content/book-slug.ts'
import { type PagePosition, parsePosition } from '../../shared/content/position.ts'
import { isInt, isObject, isOneOf, only } from '../../shared/lib/json-shape.ts'
import {
  ENDPOINT_VOICE,
  SPEECH_PROVIDERS,
  type SpeechFormat,
  type SpeechProvider,
  VOICE_ID,
} from '../../shared/read-aloud/cloud.ts'
import { OPENAI_VOICES } from '../../shared/read-aloud/openai-voices.ts'

const MAX_INDEX = 100_000

export type SpeakInput = {
  book: string
  chapter: number
  voice: string
  provider: SpeechProvider
  format: SpeechFormat
} & ({ kind: 'span'; position: PagePosition; start: number; end: number } | { kind: 'intro' })

const isIndex = (value: unknown): value is number => isInt(value, 0, MAX_INDEX)

/** Whether `voice` is one the provider could have: an ElevenLabs id, one of OpenAI's voices, or an endpoint's name. */
function isVoiceOf(provider: SpeechProvider, voice: unknown): voice is string {
  if (typeof voice !== 'string') return false
  if (provider === 'openai') return OPENAI_VOICES.includes(voice)
  return (provider === 'compatible' ? ENDPOINT_VOICE : VOICE_ID).test(voice)
}

export function parseSpeakInput(value: unknown): SpeakInput | null {
  if (!isObject(value)) return null
  if (!only(value, ['book', 'chapter', 'voice', 'provider', 'format', 'position', 'start', 'end', 'intro'])) return null
  const { book, chapter, voice, provider = 'elevenlabs', format = 'low' } = value
  if (!isBookSlug(book) || !isIndex(chapter)) return null
  if (!isOneOf(provider, SPEECH_PROVIDERS) || !isVoiceOf(provider, voice)) return null
  if (format !== 'low' && format !== 'standard') return null
  const common = { book, chapter, voice, provider, format } as const
  const hasSpan = 'position' in value || 'start' in value || 'end' in value
  if ('intro' in value) return value.intro === true && !hasSpan ? { ...common, kind: 'intro' } : null
  const position = parsePosition(value.position)
  const { start, end } = value
  if (!position || !isIndex(start) || !isIndex(end) || start >= end) return null
  return { ...common, kind: 'span', position, start, end }
}
