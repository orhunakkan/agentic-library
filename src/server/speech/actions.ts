import '@tanstack/react-start/server-only'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { samePosition } from '../../shared/content/position.ts'
import { type SayGap, sayMap, wordsFrom } from '../../shared/read-aloud/alignment.ts'
import {
  type KeyVoicesState,
  primarySubtag,
  rankCloudVoices,
  SPEECH_PROVIDER_NAMES,
  type SpeakErrorCode,
  type SpeechFormat,
  type SpeechProvider,
  type SpeechVoicesState,
} from '../../shared/read-aloud/cloud.ts'
import { OPENAI_SPEECH_MODEL, OPENAI_VOICES } from '../../shared/read-aloud/openai-voices.ts'
import type { CompiledReplacements } from '../../shared/read-aloud/replacements.ts'
import { CODE_SAY, chapterIntro, type Utterance, utterances } from '../../shared/read-aloud/sentences.ts'
import type { SpeechChapter } from '../../shared/read-aloud/speech-text.ts'
import { compatibleClient } from '../ai-endpoint/client.ts'
import { readerEndpointFetch } from '../ai-endpoint/guarded-fetch.ts'
import { getEndpoint } from '../ai-endpoint/store.ts'
import { canUse, withApiKey, withOptionalKey } from '../api-keys.ts'
import { noStoreJson } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { openAiClient } from '../openai.ts'
import { take } from '../quota.ts'
import { logError } from '../redact.ts'
import { signedInEndpoints, signedInRead } from '../signed-in.ts'
import { getSpeechModel } from '../users.ts'
import { type ElevenLabsOptions, listVoices, SPEECH_TIMEOUT_MS, type SpeechResult, synthesize } from './elevenlabs.ts'
import { parseSpeakInput, type SpeakInput } from './input.ts'
import { synthesizeWith } from './openai-speech.ts'
import { compiledReplacementsOf } from './replacements.ts'

const SPEAK_BODY_BYTES = 2 * 1024

const FORMAT_REFUSED = new Set([400, 403, 422])

const UPSTREAM_STATUS: Partial<Record<SpeakErrorCode, number>> = {
  key_rejected: 502,
  no_credits: 502,
  permission: 502,
  voice_gone: 404,
  busy: 503,
  unreachable: 502,
}

/**
 * How long the reader's endpoint may take over one sentence: longer than OpenAI, as a speech server on a small CPU is
 * slower, but under the player's 30-second START_WATCHDOG_MS, so read aloud is never left waiting on it.
 */
export const ENDPOINT_SPEECH_TIMEOUT_MS = 25_000

const speech = signedInEndpoints<SpeakErrorCode>({ maxBytes: SPEAK_BODY_BYTES })
const { fail } = speech

export interface SpeechOptions extends ElevenLabsOptions {
  now?: () => Date
}

interface LoadedChapter {
  language: string
  chapter: SpeechChapter
}

async function chapterFor(db: Db, userId: number, slug: string, index: number): Promise<LoadedChapter | null> {
  const book = await openTextBook(db, userId, slug)
  const chapter = (await book?.speechChapter(index))?.chapter
  return book && chapter ? { language: book.language, chapter } : null
}

interface Spoken {
  say: string
  previous: string
  next: string
  words: { text: string; start: number; end: number; gaps?: SayGap[] } | null
}

function around(list: readonly Utterance[], want: number, fromEnd: boolean): string {
  const picked: string[] = []
  let length = 0
  for (let i = 0; i < list.length && length < want; i++) {
    const utterance = list[fromEnd ? list.length - 1 - i : i]
    if (!utterance) break
    picked.push(utterance.say)
    length += utterance.say.length + 1
  }
  return (fromEnd ? picked.reverse() : picked).join(' ')
}

/**
 * What to say for the request, or null when its span isn't one of the page's sentences. The span of a sentence the
 * reader's list now leaves nothing of is refused too: a page planned before the list changed passes over it.
 */
function spokenFor(input: SpeakInput, loaded: LoadedChapter, replacements: CompiledReplacements | null): Spoken | null {
  const { chapter, language } = loaded
  const all = chapter.pages.flatMap((page, pageIndex) =>
    utterances(page, language, { replacements }).map((utterance) => ({ utterance, pageIndex })),
  )
  const flat = all.map((entry) => entry.utterance)
  const enough = 400
  if (input.kind === 'intro')
    return { say: chapterIntro(chapter, replacements), previous: '', next: around(flat, enough, false), words: null }
  const pageIndex = chapter.pages.findIndex((p) => samePosition(p.position, input.position))
  const page = chapter.pages[pageIndex]
  if (!page) return null
  const at = all.findIndex(
    (entry) =>
      entry.pageIndex === pageIndex && entry.utterance.start === input.start && entry.utterance.end === input.end,
  )
  const utterance = all[at]?.utterance
  if (!utterance) return null
  return {
    say: utterance.say,
    previous: around(flat.slice(0, at), enough, true),
    next: around(flat.slice(at + 1), enough, false),
    words:
      utterance.kind === 'code' && utterance.say === CODE_SAY
        ? null
        : { text: page.text, start: utterance.start, end: utterance.end, gaps: utterance.gaps },
  }
}

/** A provider's failure as the route answers it, logged by its status and code only: never the text or the key. */
function upstreamFailure(provider: SpeechProvider, result: SpeechResult & { ok: false }): Response {
  logError('read aloud speech', `${SPEECH_PROVIDER_NAMES[provider]} answered ${result.status} (${result.code})`)
  const status = UPSTREAM_STATUS[result.code]
  return status ? fail(status, result.code) : fail(502, 'failed')
}

interface Speaking {
  request: Request
  db: Db
  userId: number
  input: SpeakInput
  loaded: LoadedChapter
  spoken: Spoken
  options: SpeechOptions
}

/** ElevenLabs, with the sentences around it for its intonation, its word timings, and 128 kbps if 64 is refused. */
async function speakElevenLabs({ request, db, userId, input, loaded, spoken, options }: Speaking): Promise<Response> {
  const model = await getSpeechModel(db, userId)
  const job = (format: SpeechFormat) => ({
    voice: input.voice,
    model,
    text: spoken.say,
    previousText: spoken.previous,
    nextText: spoken.next,
    language: primarySubtag(loaded.language) || 'en',
    format,
  })
  const { result, format } = await withApiKey(
    userId,
    'elevenlabs',
    async (key): Promise<{ result: SpeechResult; format: SpeechFormat }> => {
      const first = await synthesize(key, job(input.format), request.signal, options)
      if (first.ok || input.format !== 'low' || !FORMAT_REFUSED.has(first.status))
        return { result: first, format: input.format }
      return { result: await synthesize(key, job('standard'), request.signal, options), format: 'standard' }
    },
    db,
  )
  if (!result.ok) return upstreamFailure('elevenlabs', result)
  const words = spoken.words
    ? wordsFrom(sayMap(spoken.words.text, spoken.words.start, spoken.words.end, spoken.words.gaps), result.alignment)
    : []
  return noStoreJson(200, { audio: result.audio, words, format })
}

/**
 * Speaks the sentence in one of OpenAI's voices on the reader's key, or in a voice of their endpoint, with its key when
 * it has one and through the guarded fetch. Neither gives word timings, so only the sentence is marked.
 */
async function speakWith(
  { request, db, userId, input, spoken, options }: Speaking,
  endpoint: { baseUrl: string; model: string } | null,
): Promise<Response> {
  const job = { voice: input.voice, text: spoken.say }
  const result = endpoint
    ? await withOptionalKey(
        userId,
        'compatible',
        (apiKey) =>
          synthesizeWith(
            compatibleClient({
              endpoint,
              apiKey,
              fetch: readerEndpointFetch(),
              timeoutMs: ENDPOINT_SPEECH_TIMEOUT_MS,
            }),
            { ...job, model: endpoint.model },
            request.signal,
          ),
        db,
      )
    : await withApiKey(
        userId,
        'openai',
        (apiKey) =>
          synthesizeWith(
            openAiClient({
              apiKey,
              apiBase: getConfig().openAiApiBase,
              timeoutMs: SPEECH_TIMEOUT_MS,
              fetch: options.fetch,
            }),
            { ...job, model: OPENAI_SPEECH_MODEL },
            request.signal,
          ),
        db,
      )
  if (!result.ok) return upstreamFailure(input.provider, result)
  return noStoreJson(200, { audio: result.audio, words: [], format: 'standard' })
}

/**
 * Speaks one sentence of a book the reader can open, read from the server's own copy, in an ElevenLabs voice, an
 * OpenAI voice or a voice of the reader's endpoint. Every provider takes from the one hourly speech limit first.
 */
export const handleSpeak = (request: Request, options: SpeechOptions = {}) =>
  speech.post(
    request,
    {
      log: 'read aloud speech',
      parse: parseSpeakInput,
    },
    async ({ session, db, input }) => {
      const { userId } = session
      const [loaded, replacements] = await Promise.all([
        chapterFor(db, userId, input.book, input.chapter),
        compiledReplacementsOf(db, userId),
      ])
      if (!loaded) return fail(404, 'not_found')
      const spoken = spokenFor(input, loaded, replacements)
      if (!spoken) return fail(400, 'invalid')
      let endpoint: { baseUrl: string; model: string } | null = null
      if (input.provider === 'compatible') {
        const saved = await getEndpoint(db, userId)
        if (!saved?.speechModel) return fail(409, 'no_key')
        if (!saved.speechVoices.includes(input.voice)) return fail(400, 'invalid')
        endpoint = { baseUrl: saved.baseUrl, model: saved.speechModel }
      } else if (!(await canUse(db, userId, input.provider))) return fail(409, 'no_key')
      const now = options.now?.() ?? new Date()
      const counts = input.provider === 'elevenlabs' ? 'elevenlabs' : 'other'
      const taken = await take(db, userId, 'speech', { amount: spoken.say.length, now, counts })
      if (!taken.ok) return fail(429, 'rate', { retryAt: taken.retryAt.toISOString() })
      const speaking = { request, db, userId, input, loaded, spoken, options }
      return input.provider === 'elevenlabs' ? speakElevenLabs(speaking) : speakWith(speaking, endpoint)
    },
  )

export function speechVoicesState(
  request: Request,
  book: string,
  options: ElevenLabsOptions = {},
): Promise<SpeechVoicesState> {
  return signedInRead(request, 'read aloud voices', async ({ session, db }): Promise<SpeechVoicesState> => {
    if (!isBookSlug(book)) return { state: 'not_found' }
    const language = (await openTextBook(db, session.userId, book))?.language
    if (language === undefined) return { state: 'not_found' }
    if (!(await canUse(db, session.userId, 'elevenlabs'))) return { state: 'no_key' }
    const listed = await withApiKey(session.userId, 'elevenlabs', (key) => listVoices(key, options), db)
    if (!listed.ok) {
      if (listed.code === 'unavailable') logError('read aloud voices', `ElevenLabs answered ${listed.status ?? 'none'}`)
      return { state: listed.code }
    }
    return {
      state: 'ready',
      voices: rankCloudVoices(listed.voices, language),
      model: await getSpeechModel(db, session.userId),
    }
  })
}

/**
 * The voices the reader's OpenAI key and own endpoint offer for a book they can open. It makes no outside call: OpenAI's
 * voices are a fixed list, and the endpoint's were saved with it.
 */
export function keyVoicesState(request: Request, book: string): Promise<KeyVoicesState> {
  return signedInRead(request, 'read aloud key voices', async ({ session, db }): Promise<KeyVoicesState> => {
    if (!isBookSlug(book) || !(await openTextBook(db, session.userId, book))) return { state: 'not_found' }
    const [openai, endpoint] = await Promise.all([
      canUse(db, session.userId, 'openai'),
      getEndpoint(db, session.userId),
    ])
    return {
      state: 'ready',
      openai: openai ? [...OPENAI_VOICES] : null,
      endpoint: endpoint?.speechModel ? { host: new URL(endpoint.baseUrl).host, voices: endpoint.speechVoices } : null,
    }
  })
}
