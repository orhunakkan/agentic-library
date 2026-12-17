import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getConfig } from '~/server/config'
import {
  askNote,
  type NoteAiTarget,
  noteCards,
  parseNoteAnswer,
  parseNoteCards,
  readPage,
  summariseNote,
} from '~/server/notes/ai'
import {
  NOTE_ASK_PROMPT,
  NOTE_CARDS_PROMPT,
  NOTE_READ_PROMPT,
  NOTE_SUMMARY_PROMPT,
  noteReadMessage,
} from '~/server/notes/ai-prompt'
import { BACK_MAX, FRONT_MAX } from '~/shared/flashcards/limits'
import { PAGE_TEXT_MAX } from '~/shared/notes/limits'
import { anthropicKey, anthropicStub, STUB_KEYS } from '../../../stubs/anthropic-stub'
import {
  type CompatibleStub,
  STUB_ENDPOINT_BEHAVIOURS,
  STUB_ENDPOINT_KEY,
  startCompatibleStub,
} from '../../../stubs/compatible-stub'
import { openAiKey, openAiStub, STUB_OPENAI_KEYS } from '../../../stubs/openai-stub'
import { NOTE_JUNK, NOTE_LONG_ANSWER, NOTE_LONG_TEXT } from '../../../stubs/prompt-stub'

type Sent = Record<string, unknown>

/** A fetch to the Anthropic and OpenAI stubs that keeps each body it sends. */
function capturing() {
  const sent: Sent[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST') sent.push(JSON.parse(await request.clone().text()) as Sent)
    return request.url.startsWith(getConfig().openAiApiBase) ? openAiStub(request) : anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch }
}

/** A tiny stand-in for a page's PNG: the calls only carry it. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const PNG_BASE64 = Buffer.from(PNG).toString('base64')

const claude: NoteAiTarget = { provider: 'anthropic', model: 'claude-haiku-5-5' }
const gpt: NoteAiTarget = { provider: 'openai', model: 'gpt-6.1-terra' }

describe('readPage with Claude', () => {
  it('sends the page as a base64 PNG with the read prompt and schema, and answers the text', async () => {
    const { sent, fetch } = capturing()
    expect(await readPage(claude, PNG, null, anthropicKey(), { fetch })).toEqual({
      text: 'Stub handwriting',
      model: 'claude-haiku-5-5',
      inputTokens: 1_600,
      outputTokens: 20,
    })
    const [body] = sent
    expect(body).toMatchObject({
      model: 'claude-haiku-5-5',
      system: NOTE_READ_PROMPT,
      output_config: { format: { type: 'json_schema' } },
      messages: [
        {
          role: 'user',
          content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_BASE64 } }, {}],
        },
      ],
    })
    expect(body).not.toHaveProperty('stream', true)
  })

  it('sends the reader’s own text of the page as it was beside the image', async () => {
    const { sent, fetch } = capturing()
    await readPage(claude, PNG, 'Keynes <3', anthropicKey(), { fetch })
    expect(sent[0]).toMatchObject({
      messages: [{ content: [{ type: 'image' }, { type: 'text', text: noteReadMessage('Keynes <3') }] }],
    })
  })

  it('answers bad_format for a reply that isn’t the schema, and failed for a refusal', async () => {
    const { fetch } = capturing()
    expect(await readPage(claude, PNG, null, anthropicKey(STUB_KEYS.badFormat), { fetch })).toMatchObject({
      error: 'bad_format',
      inputTokens: 1_600,
    })
    expect(await readPage(claude, PNG, null, anthropicKey(STUB_KEYS.refusal), { fetch })).toMatchObject({
      error: 'failed',
    })
  })

  it.each([
    [STUB_KEYS.rejected, 'key_rejected'],
    [STUB_KEYS.billing, 'billing'],
    [STUB_KEYS.overloaded, 'busy'],
  ])('answers the error for a key ending %s: %s, with no tokens spent', async (ending, code) => {
    const { fetch } = capturing()
    expect(await readPage(claude, PNG, null, anthropicKey(ending), { fetch })).toEqual({
      error: code,
      inputTokens: 0,
      outputTokens: 0,
    })
  })
})

describe('readPage with GPT', () => {
  it('sends the page as a data URL in high detail, to the strict schema, not stored', async () => {
    const { sent, fetch } = capturing()
    expect(await readPage(gpt, PNG, null, openAiKey(), { fetch })).toMatchObject({
      text: 'Stub handwriting',
      model: 'gpt-6.1-terra',
    })
    expect(sent[0]).toMatchObject({
      model: 'gpt-6.1-terra',
      store: false,
      instructions: NOTE_READ_PROMPT,
      text: { format: { type: 'json_schema', name: 'page_text', strict: true } },
      input: [
        {
          role: 'user',
          content: [{ type: 'input_image', image_url: `data:image/png;base64,${PNG_BASE64}`, detail: 'high' }, {}],
        },
      ],
    })
  })

  it.each([
    [STUB_OPENAI_KEYS.rejected, 'key_rejected'],
    [STUB_OPENAI_KEYS.rateLimited, 'busy'],
    [STUB_OPENAI_KEYS.refusal, 'failed'],
  ])('answers the error for a key ending %s: %s', async (ending, code) => {
    const { fetch } = capturing()
    expect(await readPage(gpt, PNG, null, openAiKey(ending), { fetch })).toMatchObject({ error: code })
  })
})

describe('the reader’s endpoint', () => {
  let stub: CompatibleStub
  const config = getConfig()

  beforeAll(async () => {
    stub = await startCompatibleStub()
  })
  afterAll(async () => {
    await stub.close()
  })
  afterEach(() => {
    config.aiEndpointPrivate = false
  })

  const endpoint = (model = 'stub-llama', baseUrl = stub.base, contextTokens = 32_000): NoteAiTarget => ({
    provider: 'compatible',
    endpoint: { baseUrl, model, contextTokens },
  })

  it('sends the page as an image_url part, to the strict schema, and answers the text', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    expect(await readPage(endpoint(), PNG, null, null)).toEqual({
      text: 'Stub handwriting',
      model: 'stub-llama',
      inputTokens: 900,
      outputTokens: 40,
    })
    expect(stub.seen[from]?.body).toMatchObject({
      model: 'stub-llama',
      response_format: { type: 'json_schema', json_schema: { name: 'page_text', strict: true } },
      messages: [
        { role: 'system', content: NOTE_READ_PROMPT },
        {
          role: 'user',
          content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_BASE64}` } }, {}],
        },
      ],
    })
  })

  it('sends its key when one is saved', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    await readPage(endpoint('stub-llama', stub.keyed), PNG, null, STUB_ENDPOINT_KEY)
    expect(stub.seen[from]?.authorization).toBe(`Bearer ${STUB_ENDPOINT_KEY}`)
  })

  it('asks again for any JSON object, keeping the image, from an endpoint that can’t follow a schema', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    expect(await readPage(endpoint(STUB_ENDPOINT_BEHAVIOURS.objectOnly), PNG, null, null)).toMatchObject({
      text: 'Stub handwriting',
    })
    const sent = stub.seen.slice(from).map((s) => s.body as Sent)
    expect(sent.map((body) => body.response_format)).toEqual([
      expect.objectContaining({ type: 'json_schema' }),
      { type: 'json_object' },
    ])
    expect(JSON.stringify(sent[1])).toContain('image_url')
    expect(JSON.stringify(sent[1])).toContain('follows this JSON schema')
  })

  it('answers no_vision for a model that refuses images, and for one that says it saw none', async () => {
    config.aiEndpointPrivate = true
    expect(await readPage(endpoint(STUB_ENDPOINT_BEHAVIOURS.noImages), PNG, null, null)).toMatchObject({
      error: 'no_vision',
    })
    expect(await readPage(endpoint(STUB_ENDPOINT_BEHAVIOURS.blind), PNG, null, null)).toMatchObject({
      error: 'no_vision',
      inputTokens: 900,
    })
  })

  it('answers unreachable when private addresses aren’t allowed, and busy when the endpoint is down', async () => {
    expect(await readPage(endpoint(), PNG, null, null)).toMatchObject({ error: 'unreachable' })
    config.aiEndpointPrivate = true
    expect(await readPage(endpoint(STUB_ENDPOINT_BEHAVIOURS.down), PNG, null, null)).toMatchObject({ error: 'busy' })
  })

  it('summarises a note in plain text, without a schema', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    expect(await summariseNote(endpoint(), ['One', 'Two'], null)).toEqual({
      summary: 'Stub summary of 2 pages.\n\n- Stub point',
      model: 'stub-llama',
      inputTokens: 900,
      outputTokens: 40,
    })
    const body = stub.seen[from]?.body as Sent
    expect(body).not.toHaveProperty('response_format')
    expect(body).toMatchObject({ messages: [{ role: 'system', content: NOTE_SUMMARY_PROMPT }, { role: 'user' }] })
  })

  it('makes cards to the schema', async () => {
    config.aiEndpointPrivate = true
    const result = await noteCards(endpoint(), ['One'], 'Walden', null)
    expect(result).toMatchObject({ model: 'stub-llama', cards: expect.any(Array) })
  })

  it('answers a question to the schema, dropping the oldest turns first when the message is too long', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    const small = endpoint('stub-llama', stub.base, 1_000)
    const page = { number: 2, text: 'x'.repeat(600) }
    const turns = ['Oldest', 'Older', 'Newest'].map((question) => ({ question, answer: 'y'.repeat(400) }))
    expect(await askNote(small, [page], turns, 'Why?', null)).toMatchObject({
      answer: 'Stub answer to “Why?” after 2 turns.',
      pages: [2],
      model: 'stub-llama',
    })
    const sent = JSON.stringify(stub.seen[from]?.body)
    expect(sent).not.toContain('Oldest')
    expect(sent).toContain('Newest')
    expect(await askNote(small, [{ number: 1, text: 'x'.repeat(2_000) }], turns, 'Why?', null)).toEqual({
      error: 'too_long',
      inputTokens: 0,
      outputTokens: 0,
    })
    expect(stub.seen.length).toBe(from + 1)
  })

  it('answers too_long, without a call, for pages that don’t fit seven tenths of a small context', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    /** 1,000 tokens of context holds 700 tokens of pages, about 1,750 characters. */
    const small = endpoint('stub-llama', stub.base, 1_000)
    expect(await summariseNote(small, ['x'.repeat(2_000)], null)).toEqual({
      error: 'too_long',
      inputTokens: 0,
      outputTokens: 0,
    })
    expect(await noteCards(small, ['x'.repeat(2_000)], 'Walden', null)).toMatchObject({ error: 'too_long' })
    expect(stub.seen.length).toBe(from)
    expect(await summariseNote(small, ['x'.repeat(1_000)], null)).toMatchObject({ summary: expect.any(String) })
  })
})

describe('summariseNote and noteCards with Claude and GPT', () => {
  it('summarises with Claude in at most 2,000 tokens, the pages as numbered blocks', async () => {
    const { sent, fetch } = capturing()
    expect(await summariseNote(claude, ['One', 'Two', 'Three'], anthropicKey(), { fetch })).toMatchObject({
      summary: 'Stub summary of 3 pages.\n\n- Stub point',
      model: 'claude-haiku-5-5',
    })
    expect(sent[0]).toMatchObject({ system: NOTE_SUMMARY_PROMPT, max_tokens: 2_000 })
    expect(sent[0]).not.toHaveProperty('output_config')
    expect(JSON.stringify(sent[0])).toContain('<page n=\\"3\\">\\nThree\\n</page>')
  })

  it('summarises with GPT', async () => {
    const { sent, fetch } = capturing()
    expect(await summariseNote(gpt, ['One'], openAiKey(), { fetch })).toMatchObject({
      summary: 'Stub summary of 1 pages.\n\n- Stub point',
    })
    expect(sent[0]).toMatchObject({ instructions: NOTE_SUMMARY_PROMPT, store: false })
    expect(sent[0]).not.toHaveProperty('text')
  })

  it('makes cards with Claude, dropping those past the limits, for the book named', async () => {
    const { sent, fetch } = capturing()
    const result = await noteCards(claude, ['Supply and demand'], 'Economics', anthropicKey(), { fetch })
    expect(result).toMatchObject({
      model: 'claude-haiku-5-5',
      cards: [
        { front: 'Stub note card 1?', back: 'Stub answer 1.' },
        { front: 'Stub note card 2?', back: 'Stub answer 2.' },
        { front: 'Stub note card 3?', back: 'Stub answer 3.' },
      ],
    })
    expect(sent[0]).toMatchObject({ system: NOTE_CARDS_PROMPT, output_config: { format: { type: 'json_schema' } } })
    expect(JSON.stringify(sent[0])).toContain('Economics')
  })

  it('makes cards with GPT to the strict schema', async () => {
    const { sent, fetch } = capturing()
    expect(await noteCards(gpt, ['One'], 'Walden', openAiKey(), { fetch })).toMatchObject({
      cards: expect.arrayContaining([{ front: 'Stub note card 1?', back: 'Stub answer 1.' }]),
    })
    expect(sent[0]).toMatchObject({ text: { format: { type: 'json_schema', name: 'note_cards', strict: true } } })
  })

  it('answers bad_format for cards that aren’t the schema', async () => {
    const { fetch } = capturing()
    expect(await noteCards(claude, [`One ${NOTE_JUNK}`], 'Walden', anthropicKey(), { fetch })).toMatchObject({
      error: 'bad_format',
    })
  })
})

describe('askNote with Claude and GPT', () => {
  const PAGES = [
    { number: 1, text: 'Supply' },
    { number: 3, text: 'Demand' },
  ]
  const TURN = { question: 'Who?', answer: 'Keynes.' }

  it('answers with Claude, naming the pages sent that it used, once each and in order', async () => {
    const { sent, fetch } = capturing()
    expect(await askNote(claude, PAGES, [TURN], 'Why?', anthropicKey(), { fetch })).toEqual({
      answer: 'Stub answer to “Why?” after 1 turns.',
      pages: [1, 3],
      model: 'claude-haiku-5-5',
      inputTokens: 1_600,
      outputTokens: 20,
    })
    expect(sent[0]).toMatchObject({
      system: NOTE_ASK_PROMPT,
      max_tokens: 2_000,
      output_config: { format: { type: 'json_schema' } },
    })
    expect(JSON.stringify(sent[0])).toContain('<page n=\\"3\\">\\nDemand')
  })

  it('answers with GPT to the strict schema', async () => {
    const { sent, fetch } = capturing()
    expect(await askNote(gpt, PAGES, [], 'Why?', openAiKey(), { fetch })).toMatchObject({
      answer: 'Stub answer to “Why?” after 0 turns.',
      pages: [1, 3],
    })
    expect(sent[0]).toMatchObject({
      instructions: NOTE_ASK_PROMPT,
      store: false,
      text: { format: { type: 'json_schema', name: 'note_answer', strict: true } },
    })
  })

  it('cuts an answer to 8,000 characters, so it can be sent back as a turn', async () => {
    const { fetch } = capturing()
    const result = await askNote(claude, PAGES, [], `Why ${NOTE_LONG_ANSWER}`, anthropicKey(), { fetch })
    if (!('answer' in result)) throw new Error(JSON.stringify(result))
    expect([...result.answer]).toHaveLength(8_000)
    expect(result.answer.endsWith('😀')).toBe(true)
  })

  it('answers bad_format for an answer that isn’t the schema, failed for a refusal, and a key’s own error', async () => {
    const { fetch } = capturing()
    const junk = [{ number: 1, text: NOTE_JUNK }]
    expect(await askNote(claude, junk, [], 'Why?', anthropicKey(), { fetch })).toMatchObject({ error: 'bad_format' })
    expect(await askNote(claude, PAGES, [], 'Why?', anthropicKey(STUB_KEYS.refusal), { fetch })).toMatchObject({
      error: 'failed',
    })
    expect(await askNote(gpt, PAGES, [], 'Why?', openAiKey(STUB_OPENAI_KEYS.rejected), { fetch })).toMatchObject({
      error: 'key_rejected',
    })
  })
})

describe('parseNoteAnswer', () => {
  it('reads an answer with the pages it used, dropping any that weren’t sent', () => {
    expect(parseNoteAnswer({ answer: ' Because. ', pages: [5, 2, 2, 9, '1', 1.5] }, [1, 2, 5])).toEqual({
      answer: 'Because.',
      pages: [2, 5],
    })
    expect(parseNoteAnswer({ answer: 'Not in the note.', pages: [] }, [1])).toEqual({
      answer: 'Not in the note.',
      pages: [],
    })
  })

  it('needs an answer and a list of pages', () => {
    for (const value of [null, {}, { answer: ' ', pages: [] }, { answer: 3, pages: [] }, { answer: 'x', pages: 1 }])
      expect(parseNoteAnswer(value, [1])).toBeNull()
  })
})

describe('the text read from a page', () => {
  it('is cut at the last line break before 5,000 characters', async () => {
    const { fetch } = capturing()
    const result = await readPage(claude, PNG, null, anthropicKey(STUB_KEYS.longPage), { fetch })
    expect(PAGE_TEXT_MAX).toBe(5_000)
    if (!('text' in result)) throw new Error(JSON.stringify(result))
    expect(result.text.length).toBeLessThanOrEqual(5_000)
    expect(NOTE_LONG_TEXT.startsWith(result.text)).toBe(true)
    expect(NOTE_LONG_TEXT[result.text.length]).toBe('\n')
  })
})

describe('the text a model answers for a page', () => {
  it('keeps line breaks and tabs, and drops other control characters, which the database can’t all store', async () => {
    const { fetch } = capturing()
    expect(await readPage(claude, PNG, null, anthropicKey(STUB_KEYS.controlPage), { fetch })).toMatchObject({
      text: 'Line one\n\tTwo\nThree',
    })
  })
})

describe('parseNoteCards', () => {
  const card = (i: number) => ({ front: `Q${i}`, back: `A${i}` })

  it('keeps cards within the limits, trimmed, at most 12', () => {
    const cards = [
      { front: '  Q  ', back: ' A ' },
      { front: 'x'.repeat(FRONT_MAX + 1), back: 'A' },
      { front: 'Q', back: 'x'.repeat(BACK_MAX + 1) },
      { front: '', back: 'A' },
      { front: 'Q', back: 3 },
      'not a card',
      ...Array.from({ length: 14 }, (_, i) => card(i)),
    ]
    const parsed = parseNoteCards({ cards })
    expect(parsed?.[0]).toEqual({ front: 'Q', back: 'A' })
    expect(parsed).toHaveLength(12)
    expect(parseNoteCards({ cards: [{ front: 'x'.repeat(FRONT_MAX), back: 'y'.repeat(BACK_MAX) }] })).toHaveLength(1)
  })

  it('needs at least one card', () => {
    expect(parseNoteCards({ cards: [{ front: '', back: '' }] })).toBeNull()
    expect(parseNoteCards({ cards: 'none' })).toBeNull()
    expect(parseNoteCards(null)).toBeNull()
  })
})
