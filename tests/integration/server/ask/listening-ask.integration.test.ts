import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { saveKey } from '~/server/api-keys'
import { listeningAskState } from '~/server/ask/listening'
import { handleListeningAsk } from '~/server/ask/listening-ask'
import { pairAudiobook } from '~/server/audiobooks/pairing'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { ASK_LIMIT } from '~/server/rate-limit'
import { setAiModel } from '~/server/users'
import { privateBookSlug } from '~/shared/content/book-slug'
import { anthropicKey, anthropicStub } from '../../../stubs/anthropic-stub'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import { openAiKey, openAiStub } from '../../../stubs/openai-stub'
import { readyAudiobook, readyEbook, transcribedPieces } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { spend } from '../../../support/server/quota'
import { newReader, sessionCookie } from '../../../support/server/users'

const db = () => getDb()
const config = getConfig()
const origin = config.appOrigin
const MINUTE = 60_000

let endpoint: CompatibleStub
beforeAll(async () => {
  endpoint = await startCompatibleStub()
})
afterAll(async () => {
  await endpoint.close()
  await closeDb()
})
beforeEach(() => {
  config.aiEndpointPrivate = true
  endpoint.seen.length = 0
})
afterEach(() => {
  config.aiEndpointPrivate = false
})

/** What was sent to a provider, as one string to search for words. */
function capturing() {
  const sent: string[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST') sent.push(await request.clone().text())
    return request.url.startsWith(config.openAiApiBase) ? openAiStub(request) : anthropicStub(request)
  }) as typeof globalThis.fetch
  return { fetch, all: () => [...sent, ...endpoint.seen.map((seen) => JSON.stringify(seen.body))].join('\n') }
}

const PROVIDERS = {
  Claude: (userId: number) => saveKey(db(), userId, 'anthropic', anthropicKey()),
  GPT: async (userId: number) => {
    await saveKey(db(), userId, 'openai', openAiKey())
    await setAiModel(db(), userId, 'gpt-6.2-astra')
  },
  'an endpoint': async (userId: number) => {
    await saveEndpoint(db(), userId, { baseUrl: endpoint.base, model: 'stub-llama', contextTokens: 32_000 })
    await setAiModel(db(), userId, 'compatible')
  },
}
type Provider = keyof typeof PROVIDERS

async function listener(provider: Provider | null = 'Claude') {
  const { id: userId } = await newReader(db())
  if (provider) await PROVIDERS[provider](userId)
  const audiobookId = await readyAudiobook(raw, userId, [10 * MINUTE, 10 * MINUTE], ['Calm', 'The Storm'])
  return { userId, audiobookId, cookie: await sessionCookie(db(), userId) }
}

/** The ebook's pages: the word of each sentence that only it has tells whether the sentence was sent. */
const EBOOK = {
  title: 'Quiet Water',
  chapters: ['Calm', 'The Storm'],
  pages: [
    ['<p>The harbour was quiet. Nobody spoke of Aldous.</p>'],
    ['<p>Morning brought Beatrix. The lantern hid Corwin. At noon came Delphine.</p>', '<p>Then Evander left.</p>'],
  ],
}

async function pairedWithSentences(userId: number, audiobookId: string, marked: boolean) {
  const ebookId = await readyEbook(raw, userId, EBOOK)
  expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
  const text = 'Morning brought Beatrix. The lantern hid Corwin. At noon came Delphine.'
  const sentences = ['Morning brought Beatrix.', 'The lantern hid Corwin.', 'At noon came Delphine.']
  if (marked)
    for (const [seq, sentence] of sentences.entries())
      await raw`
        insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text, ebook_chapter, page,
          start_offset, end_offset, aligned)
        values (${audiobookId}, ${seq}, 1, ${10 * MINUTE + seq * 5000}, ${10 * MINUTE + seq * 5000 + 4000}, ${sentence},
          1, 1, ${text.indexOf(sentence)}, ${text.indexOf(sentence) + sentence.length}, true)`
  return ebookId
}

const body = (over: Record<string, unknown> = {}) => ({
  episode: '2',
  positionMs: 6000,
  question: 'Who is that?',
  history: [],
  ...over,
})

const ask = (audiobookId: string, cookie: string | null, payload: unknown, fetch?: typeof globalThis.fetch) =>
  handleListeningAsk(
    new Request(`${origin}/account/books/${audiobookId}/ask`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(payload),
    }),
    audiobookId,
    { fetch },
  )

const refusal = async (response: Response) => [response.status, await response.json()]
type Event = { type: string; [field: string]: unknown }
const events = async (response: Response) =>
  (await response.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Event)

async function asked(userId: number) {
  const settled = async () => {
    const [row] = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'book.asked' and user_id = ${userId} order by id desc limit 1`
    expect(row?.detail).toHaveProperty('servedBy')
    return row?.detail
  }
  return vi.waitFor(settled)
}

const EACH = Object.keys(PROVIDERS) as Provider[]

describe('POST /account/books/<id>/ask', () => {
  it.each(EACH)('sends %s the paired ebook up to the sentence being narrated, and no later word', async (provider) => {
    const { userId, audiobookId, cookie } = await listener(provider)
    const ebookId = await pairedWithSentences(userId, audiobookId, true)
    const out = capturing()
    const response = await ask(audiobookId, cookie, body(), out.fetch)
    expect(response.status).toBe(200)
    expect((await events(response)).at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(out.all()).toContain('The lantern hid Corwin.')
    expect(out.all()).toContain('The reader is 0:06 into audio chapter 2, “The Storm”.')
    expect(out.all()).not.toMatch(/Delphine|Evander/)
    expect(await asked(userId)).toMatchObject({
      book: privateBookSlug(ebookId),
      listening: 'sentence',
      wholeBook: false,
      action: null,
    })
  })

  it.each(EACH)('sends %s the transcript up to the last word heard', async (provider) => {
    const { userId, audiobookId, cookie } = await listener(provider)
    await transcribedPieces(raw, audiobookId, 'done', [
      'Aldous slept.',
      '',
      'Beatrix woke. Corwin came. Delphine left.',
    ])
    const out = capturing()
    const response = await ask(audiobookId, cookie, body({ positionMs: 2000 }), out.fetch)
    expect((await events(response)).at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(out.all()).toContain('Beatrix woke. Corwin came.')
    expect(out.all()).toContain('may misspell names')
    expect(out.all()).not.toContain('Delphine')
    expect(await asked(userId)).toMatchObject({ book: privateBookSlug(audiobookId), listening: 'transcript' })
  })

  it.each(EACH)('sends %s whole pages before the estimate, and says they stop early', async (provider) => {
    const { userId, audiobookId, cookie } = await listener(provider)
    await pairedWithSentences(userId, audiobookId, false)
    const out = capturing()
    await events(await ask(audiobookId, cookie, body({ positionMs: 2 * MINUTE }), out.fetch))
    expect(out.all()).toContain('Nobody spoke of Aldous.')
    expect(out.all()).toContain('The documents stop a little before that moment.')
    expect(out.all()).not.toMatch(/Beatrix|Corwin|Delphine|Evander/)
    expect(await asked(userId)).toMatchObject({ listening: 'chapter' })
  })

  it('links a citation of the transcript to the time it was said', async () => {
    const { audiobookId, cookie } = await listener()
    await transcribedPieces(raw, audiobookId, 'done', ['Aldous slept.', '', 'Beatrix woke.', ''])
    const out = await events(await ask(audiobookId, cookie, body(), capturing().fetch))
    expect(out.find((event) => event.type === 'citation')).toMatchObject({
      pageHref: `/account/books/${audiobookId}?listen=2&at=0`,
      label: 'Ch. 2 · 0:00',
    })
  })

  it('gives “What was just said?” the last 800 characters heard, from where a sentence starts', async () => {
    const { audiobookId, cookie } = await listener()
    const sentences = Array.from({ length: 60 }, (_, i) => `Wave number ${i} broke on the shore.`)
    await transcribedPieces(raw, audiobookId, 'done', [sentences.join(' ')])
    const out = capturing()
    const question = body({ episode: '1', positionMs: 5 * MINUTE, question: 'What was just said?', action: 'explain' })
    await events(await ask(audiobookId, cookie, question, out.fetch))
    const passage = /<passage>\\n(.*?)\\n<\/passage>/.exec(out.all())?.[1] ?? ''
    expect(passage.length).toBeLessThanOrEqual(800)
    expect(passage.length).toBeGreaterThan(700)
    expect(passage).toMatch(/^Wave number \d+ broke on the shore\. /)
    expect(passage).toMatch(/Wave number 59 broke on the shore\.$/)
    expect(out.all()).toContain('<request kind=\\"explain\\">')
  })

  it('recaps and summarises up to the place', async () => {
    const { userId, audiobookId, cookie } = await listener()
    await pairedWithSentences(userId, audiobookId, true)
    for (const action of ['recap', 'summary']) {
      const out = capturing()
      await events(await ask(audiobookId, cookie, body({ action }), out.fetch))
      expect(out.all()).toContain(`<request kind=\\"${action}\\">`)
      expect(out.all()).not.toMatch(/Delphine|Evander/)
      expect(await asked(userId)).toMatchObject({ action, listening: 'sentence' })
    }
  })

  it('records a question asked aloud, and keeps a conversation’s tutor mode', async () => {
    const { userId, audiobookId, cookie } = await listener()
    await pairedWithSentences(userId, audiobookId, true)
    const out = capturing()
    await events(await ask(audiobookId, cookie, body({ spoken: true, conversation: true, tutor: true }), out.fetch))
    expect(out.all()).toContain('The reader turned on tutor mode')
    expect(out.all()).toContain('two to four short sentences')
    expect(await asked(userId)).toMatchObject({ spoken: true, conversation: true, tutor: true })
  })

  it('says why it can’t answer at a place, sending nothing and taking no quota', async () => {
    const { userId, audiobookId, cookie } = await listener()
    const out = capturing()
    const send = (over = {}) => ask(audiobookId, cookie, body(over), out.fetch).then(refusal)
    expect(await send()).toEqual([422, { error: 'no_text' }])
    await transcribedPieces(raw, audiobookId, 'waiting', ['', null])
    expect(await send()).toEqual([422, { error: 'no_text' }])
    expect(await send({ episode: '1' })).toEqual([422, { error: 'too_early' }])
    expect(await send({ episode: '9' })).toEqual([404, { error: 'not_found' }])
    expect(await send({ quote: 'Aldous' })).toEqual([400, { error: 'invalid' }])
    expect(out.all()).toBe('')
    expect(await raw`select 1 from audit_events where event = 'book.asked' and user_id = ${userId}`).toHaveLength(0)
  })

  it('refuses a signed-out reader, another reader’s audiobook, a text book and no key', async () => {
    const { userId, audiobookId } = await listener(null)
    const cookie = await sessionCookie(db(), userId)
    const ebookId = await pairedWithSentences(userId, audiobookId, true)
    const other = await listener()
    expect(await refusal(await ask(audiobookId, null, body()))).toEqual([401, { error: 'signed_out' }])
    expect(await refusal(await ask(audiobookId, other.cookie, body()))).toEqual([404, { error: 'not_found' }])
    expect(await refusal(await ask(ebookId, cookie, body()))).toEqual([404, { error: 'not_found' }])
    expect(await refusal(await ask('nope', cookie, body()))).toEqual([404, { error: 'not_found' }])
    expect(await refusal(await ask(audiobookId, cookie, body()))).toEqual([409, { error: 'no_key' }])
  })

  it('shares the hourly limit with Ask in the reader', async () => {
    const { userId, audiobookId, cookie } = await listener()
    await pairedWithSentences(userId, audiobookId, true)
    await spend(db(), userId, 'ask', ASK_LIMIT.max)
    expect(await refusal(await ask(audiobookId, cookie, body()))).toEqual([
      429,
      { error: 'limit', retryAt: expect.any(String) },
    ])
  })
})

describe('listeningAskState', () => {
  const state = (cookie: string | null, id: string, positionMs = 6000, episode = '2') =>
    listeningAskState(new Request(origin, { headers: cookie ? { cookie } : {} }), { id, episode, positionMs })

  it('says what an answer would draw on, with none of the text', async () => {
    const { userId, audiobookId, cookie } = await listener()
    expect(await state(cookie, audiobookId)).toEqual({ state: 'no_text', paired: false })
    await transcribedPieces(raw, audiobookId, 'waiting', ['Aldous slept.', null, null])
    expect(await state(cookie, audiobookId)).toEqual({ state: 'transcribing', done: 1, pieces: 3 })
    expect(await state(cookie, audiobookId, 6000, '1')).toEqual({
      state: 'ready',
      basis: 'transcript',
      conversation: privateBookSlug(audiobookId),
      language: 'en',
    })
    const ebookId = await pairedWithSentences(userId, audiobookId, true)
    expect(await state(cookie, audiobookId)).toEqual({
      state: 'ready',
      basis: 'sentence',
      conversation: privateBookSlug(ebookId),
      language: 'en',
    })
    expect(await state(cookie, audiobookId, 6000, '1')).toMatchObject({ basis: 'transcript' })
  })

  it('is signed_out without a session, and unavailable for a book that isn’t there', async () => {
    const { audiobookId } = await listener()
    const other = await listener()
    expect(await state(null, audiobookId)).toEqual({ state: 'signed_out' })
    expect(await state(other.cookie, audiobookId)).toEqual({ state: 'unavailable' })
  })
})
