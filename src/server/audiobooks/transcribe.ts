import '@tanstack/react-start/server-only'
import OpenAI from 'openai'
import { type TranscribeProblem, UNSPACED } from '../../shared/audiobooks/transcript.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { compatibleClient, compatibleErrorCode, endpointFailure } from '../ai-endpoint/client.ts'
import { guardedFetch } from '../ai-endpoint/guarded-fetch.ts'
import { getConfig } from '../config.ts'
import { openAiClient } from '../openai.ts'
import { logError } from '../redact.ts'
import type { CutPiece } from './pieces.ts'

/**
 * What transcribes: the operator's own server, whose answers give each word's time, or OpenAI, whose model gives only
 * text.
 */
export type TranscribeTarget =
  | { source: 'server'; baseUrl: string; model: string; timed: true }
  | { source: 'openai'; model: 'gpt-transcribe'; timed: false }

/** How long a piece is: without times in the answer, a piece's own start and end are all that place its words. */
export const PIECE_MS = { timed: 300_000, untimed: 20_000 }
/** How much more is cut on each side of a timed piece, so a word said across a seam is heard whole by both sides. */
export const SEAM_MS = 2_000

/** A slow server may take minutes over five minutes of sound. */
const TIMEOUT_MS = { server: 15 * 60_000, openai: 2 * 60_000 }

/** A word as it was said, and when, in milliseconds from the start of its audio file. */
export interface TimedWord {
  text: string
  startMs: number
  endMs: number
}

/**
 * The stretch of a file whose words are wanted, and the stretch that was cut and sent, which is longer by the seams
 * when the answer has times.
 */
export interface Stretch {
  startMs: number
  endMs: number
  cutFromMs: number
  cutToMs: number
  timed: boolean
}

/** A piece ready to send: its own stretch, and the audio cut for it, up to `cutToMs`. */
export interface ReadyPiece {
  startMs: number
  endMs: number
  cut: CutPiece
  cutToMs: number
}

export type TranscribeAnswer =
  | { ok: true; words: TimedWord[] }
  | { ok: false; problem: TranscribeProblem; retry: boolean }

const PASSING: ReadonlySet<TranscribeProblem> = new Set(['busy', 'unreachable', 'failed'])
/** A piece that failed, and whether the same may work later. */
export const failure = (problem: TranscribeProblem): TranscribeAnswer => ({
  ok: false,
  problem,
  retry: PASSING.has(problem),
})

/** The two-letter codes of the languages Whisper was trained on, from its tokenizer. */
const WHISPER_LANGUAGES = new Set(
  (
    'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml ' +
    'cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am ' +
    'yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt ln ha ba jw su'
  ).split(' '),
)

/** A book's language as Whisper calls it, or null for one it doesn't know, which the model then detects itself. */
function whisperLanguage(language: string | null): string | null {
  const code = language === 'nb' ? 'no' : language
  return code && WHISPER_LANGUAGES.has(code) ? code : null
}

/** A word or a token as an answer gives it, in seconds from the start of the audio sent. */
interface Heard {
  text: string
  start: number
  end: number
  /** Whether it is known to be a whole word, so nothing joins it. */
  whole: boolean
}

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** The words or tokens of a list that have a text and times; any other entry is left out. */
const heardIn = (words: unknown, whole: boolean): Heard[] =>
  listOf(words).flatMap((word) =>
    isObject(word) && typeof word.word === 'string' && isTime(word.start) && isTime(word.end)
      ? [{ text: word.word, start: word.start, end: word.end, whole }]
      : [],
  )

const WORDS = new RegExp(`${UNSPACED.source}|(?:(?!${UNSPACED.source})\\S)+`, 'gu')

/** The words of a text whose own times aren't known, spread over the time it took by their length. */
function spread(text: string, start: number, end: number): Heard[] {
  const words = text.match(WORDS) ?? []
  const total = words.reduce((n, word) => n + word.length, 0)
  let before = 0
  return words.map((word) => {
    const from = start + ((end - start) * before) / total
    before += word.length
    return { text: word, start: from, end: start + ((end - start) * before) / total, whole: true }
  })
}

/** Each segment's own words or tokens, or, when it has none with times, its text spread over it. */
const heardInSegments = (segments: unknown): Heard[] =>
  listOf(segments).flatMap((segment) => {
    if (!isObject(segment)) return []
    const words = heardIn(segment.words, false)
    if (words.length) return words
    const { text, start, end } = segment
    return typeof text === 'string' && isTime(start) && isTime(end) ? spread(text, start, end) : []
  })

/**
 * Joins tokens into words. A token that starts a word begins with a space, so one without joins the token before it,
 * even from the segment before, unless either is in a script written without spaces. Where no token begins with one,
 * they are whole words, as some servers give them in their segments.
 */
function joined(heard: readonly Heard[]): Heard[] {
  if (!heard.some((token) => /^\s/.test(token.text))) return [...heard]
  const words: Heard[] = []
  for (const token of heard) {
    const last = words.at(-1)
    const starts = !last || last.whole || token.whole || /^\s/.test(token.text)
    if (starts || UNSPACED.test(last.text) || UNSPACED.test(token.text)) words.push({ ...token })
    else {
      last.text += token.text
      last.end = token.end
    }
  }
  return words
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
/** A NUL or a lone surrogate, which Postgres refuses in text. */
const UNSTORABLE = /[\0\p{Surrogate}]/gu

/**
 * The words as they are kept: timed from the start of the file, only those whose middle is in the piece's own stretch,
 * so no seam loses or doubles one, and their times in order within it.
 */
function placed(heard: readonly Heard[], stretch: Stretch): TimedWord[] {
  const { startMs, endMs, cutFromMs, cutToMs } = stretch
  const words: TimedWord[] = []
  const inFile = (seconds: number) => clamp(cutFromMs + seconds * 1000, cutFromMs, cutToMs)
  let previousEnd = cutFromMs
  for (const word of heard) {
    const text = word.text.replace(UNSTORABLE, '').trim()
    /** whisper.cpp gives a token it couldn't time less than nothing. */
    const from = word.start < 0 ? previousEnd : inFile(word.start)
    const to = Math.max(from, inFile(word.end))
    previousEnd = to
    const middle = (from + to) / 2
    if (!text || middle < startMs || middle >= endMs) continue
    const last = words.at(-1)
    const start = Math.max(last?.startMs ?? startMs, Math.round(from))
    words.push({ text, startMs: start, endMs: clamp(Math.round(to), Math.max(start, last?.endMs ?? start), endMs) })
  }
  return words
}

/**
 * The words of a transcription answer, from the best times it gives: its own list of words, its segments' words or
 * tokens, or its segments, whose text is spread over them, as a whole answer is over its piece when no times were asked
 * for. 'no_times' when they were and it gave only text, and null when it isn't a transcription.
 */
export function readWords(value: unknown, stretch: Stretch): TimedWord[] | 'no_times' | null {
  if (!isObject(value)) return null
  const { text } = value
  if (typeof text !== 'string' && !Array.isArray(value.words) && !Array.isArray(value.segments)) return null
  const said = typeof text === 'string' ? text : ''
  if (!stretch.timed) {
    /** Over the piece's own stretch: the cut begins up to a frame before it, where the first word would be dropped. */
    const { startMs, endMs } = stretch
    return placed(spread(said, 0, (endMs - startMs) / 1000), { ...stretch, cutFromMs: startMs, cutToMs: endMs })
  }
  const words = heardIn(value.words, true)
  const heard = words.length ? words : joined(heardInSegments(value.segments))
  return said.trim() && !heard.length ? 'no_times' : placed(heard, stretch)
}

/** What a failed call comes to: a status, or a connection that failed. */
function problemOf(error: unknown): TranscribeProblem {
  const status = error instanceof OpenAI.APIError ? error.status : undefined
  if (status === 404) return 'no_model'
  if (status === 408 || status === 409) return 'busy'
  const code = compatibleErrorCode(error)
  if (code === 'key_rejected' || code === 'billing' || code === 'busy' || code === 'unreachable') return code
  return status !== undefined && status >= 400 && status < 500 ? 'bad_audio' : 'failed'
}

/**
 * The client for a target. The operator's server is called through the guarded fetch, private addresses and all, as
 * Node's own fetch gives up on an answer that takes over five minutes to begin.
 */
function clientFor(target: TranscribeTarget, apiKey: string | null): OpenAI {
  const { appOrigin, openAiApiBase } = getConfig()
  const timeoutMs = TIMEOUT_MS[target.source]
  if (target.source === 'openai') return openAiClient({ apiKey: apiKey ?? '', apiBase: openAiApiBase, timeoutMs })
  const ownHosts = [new URL(appOrigin).host]
  return compatibleClient({
    endpoint: { baseUrl: target.baseUrl },
    apiKey: null,
    fetch: guardedFetch({ allowPrivate: true, ownHosts, what: 'the transcription server' }),
    timeoutMs,
  })
}

/** Asks once for the text of an audio file, as each target wants to be asked. What comes back is checked by `readWords`. */
function ask(target: TranscribeTarget, file: File, book: string | null, client: OpenAI, signal: AbortSignal) {
  const language = whisperLanguage(book)
  const options = { signal, maxRetries: 0 }
  if (target.source === 'openai')
    return client.audio.transcriptions.create(
      { file, model: target.model, response_format: 'json', ...(language ? { languages: [language] } : {}) },
      options,
    )
  return client.audio.transcriptions.create(
    {
      file,
      model: target.model,
      response_format: 'verbose_json',
      timestamp_granularities: ['word', 'segment'],
      ...(language ? { language } : {}),
    },
    options,
  )
}

/**
 * Transcribes one piece and answers its words, or why not and whether to try again. The audio and the words are never
 * logged, only what kind of failure it was; a call stopped by `signal` isn't logged at all.
 */
export async function transcribePiece(
  target: TranscribeTarget,
  { startMs, endMs, cut, cutToMs }: ReadyPiece,
  language: string | null,
  apiKey: string | null,
  signal: AbortSignal,
): Promise<TranscribeAnswer> {
  if (!cut.bytes.length) return { ok: true, words: [] }
  let answer: unknown
  try {
    const file = new File([cut.bytes], cut.name, { type: cut.mediaType })
    answer = await ask(target, file, language, clientFor(target, apiKey), signal)
  } catch (error) {
    if (!signal.aborted) logError('transcription', endpointFailure(error))
    return failure(problemOf(error))
  }
  const words = readWords(answer, { startMs, endMs, cutFromMs: cut.startMs, cutToMs, timed: target.timed })
  if (words === null) return failure('failed')
  return words === 'no_times' ? failure('no_times') : { ok: true, words }
}
