import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { getConfig } from '~/server/config'
import { type ExtractJob, extractChapter } from '~/server/xray/extract'
import { XRAY_SYSTEM_PROMPT } from '~/server/xray/prompt'
import { anthropicKey, STUB_KEYS } from '../../../stubs/anthropic-stub'
import {
  type CompatibleStub,
  STUB_ENDPOINT_BEHAVIOURS,
  STUB_ENDPOINT_KEY,
  startCompatibleStub,
} from '../../../stubs/compatible-stub'
import { geminiKey, STUB_GEMINI_KEYS } from '../../../stubs/gemini-stub'
import { capturingAi, openAiKey, STUB_OPENAI_KEYS } from '../../../stubs/openai-stub'
import { XRAY_JUNK } from '../../../stubs/prompt-stub'

type Sent = Record<string, unknown>

/** A fetch to the Anthropic, OpenAI and Gemini stubs that keeps each body it sends. */
const capturing = () => capturingAi(getConfig().openAiApiBase, getConfig().geminiApiBase)

const job = (over: Partial<ExtractJob> = {}): ExtractJob => ({
  target: { provider: 'anthropic', model: 'claude-haiku-5-5' },
  bookTitle: 'Pride and Prejudice',
  chapterTitle: 'Chapter 2',
  chapterNumber: 2,
  knownNames: ['Mr. Bennet'],
  parts: ['Chapter 2: Chapter 2, page 1\n\nMr. Bennet was among the earliest of those who waited on Mr. Bingley.'],
  ...over,
})

/** The text of the one message a request sent, whichever provider it went to. */
function messageOf(body: Sent): string {
  const list = (body.messages ?? body.input) as { role: string; content: string }[]
  return list.filter((m) => m.role === 'user').map((m) => m.content)[0] ?? ''
}

describe('extractChapter with Claude', () => {
  it('asks Haiku for the schema at low effort, streamed, without citations or fallbacks, and reads the entries', async () => {
    const { sent, fetch } = capturing()
    const result = await extractChapter(job(), anthropicKey(), { fetch })
    expect(result).toEqual({
      entries: expect.arrayContaining([
        { name: 'Person of chapter 2', kind: 'person', aliases: [], note: 'Met in chapter 2.' },
        { name: 'Netherfield', kind: 'place', aliases: [], note: 'Talked of in chapter 2.' },
      ]),
      model: 'claude-haiku-5-5',
      inputTokens: 1_500,
      outputTokens: 300,
    })
    const [body] = sent
    expect(body).toMatchObject({
      model: 'claude-haiku-5-5',
      stream: true,
      max_tokens: 16_000,
      system: XRAY_SYSTEM_PROMPT,
      output_config: { format: { type: 'json_schema' }, effort: 'low' },
    })
    expect(body).not.toHaveProperty('fallbacks')
    expect(JSON.stringify(body)).not.toContain('"citations"')
    expect(messageOf(body as Sent)).toContain('<known-names>\nMr. Bennet\n</known-names>')
  })

  it('sends a two-part chapter in two calls, each part knowing the names found before it', async () => {
    const { sent, fetch } = capturing()
    const result = await extractChapter(
      job({ parts: ['Chapter 2: Chapter 2, page 1\n\nFirst part.', 'Chapter 2: Chapter 2, page 9\n\nSecond part.'] }),
      anthropicKey(),
      { fetch },
    )
    expect(sent).toHaveLength(2)
    expect(messageOf(sent[0] as Sent)).toContain('First part.')
    expect(messageOf(sent[0] as Sent)).not.toContain('Person of chapter 2')
    expect(messageOf(sent[1] as Sent)).toContain('Second part.')
    expect(messageOf(sent[1] as Sent)).toMatch(/<known-names>\nMr. Bennet\nPerson of chapter 2\n/)
    expect(result).toMatchObject({ inputTokens: 3_000, outputTokens: 600 })
    if (!('entries' in result)) throw new Error('expected entries')
    expect(result.entries.filter((e) => e.name === 'Person of chapter 2')).toHaveLength(1)
  })

  it('answers bad_format for a reply that isn’t the schema', async () => {
    const { fetch } = capturing()
    expect(await extractChapter(job({ parts: [`A page. ${XRAY_JUNK}`] }), anthropicKey(), { fetch })).toMatchObject({
      error: 'bad_format',
    })
  })

  it.each([
    [STUB_KEYS.rejected, 'key_rejected'],
    [STUB_KEYS.billing, 'billing'],
    [STUB_KEYS.overloaded, 'busy'],
    [STUB_KEYS.refusal, 'failed'],
  ])('answers the error for a key ending %s: %s', async (ending, code) => {
    const { fetch } = capturing()
    expect(await extractChapter(job(), anthropicKey(ending), { fetch })).toMatchObject({ error: code })
  })

  it('stops at the first part that fails and sends no more', async () => {
    const { sent, fetch } = capturing()
    const result = await extractChapter(job({ parts: [`One. ${XRAY_JUNK}`, 'Two.'] }), anthropicKey(), { fetch })
    expect(result).toMatchObject({ error: 'bad_format' })
    expect(sent).toHaveLength(1)
  })

  it('keeps the tokens spent on the parts before the one that failed, for the audit', async () => {
    const { fetch } = capturing()
    const result = await extractChapter(job({ parts: ['One.', `Two. ${XRAY_JUNK}`] }), anthropicKey(), { fetch })
    expect(result).toMatchObject({ error: 'bad_format', inputTokens: 3_000, outputTokens: 600 })
  })

  it('makes no call for a chapter with no parts', async () => {
    const { sent, fetch } = capturing()
    expect(await extractChapter(job({ parts: [] }), anthropicKey(), { fetch })).toEqual({
      entries: [],
      model: 'claude-haiku-5-5',
      inputTokens: 0,
      outputTokens: 0,
    })
    expect(sent).toHaveLength(0)
  })
})

describe('extractChapter with GPT', () => {
  const gpt = { provider: 'openai', model: 'gpt-6-luna' } as const

  it('asks for the strict schema, not stored, and reads the entries', async () => {
    const { sent, fetch } = capturing()
    const result = await extractChapter(job({ target: gpt }), openAiKey(), { fetch })
    expect(result).toMatchObject({ model: 'gpt-6-luna', inputTokens: 1_200, outputTokens: 300 })
    if (!('entries' in result)) throw new Error('expected entries')
    expect(result.entries.map((e) => e.name)).toContain('Person of chapter 2')
    expect(sent[0]).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
      instructions: XRAY_SYSTEM_PROMPT,
      text: { format: { type: 'json_schema', name: 'xray', strict: true } },
    })
  })

  it('sends a two-part chapter in two calls, each part knowing the names found before it', async () => {
    const { sent, fetch } = capturing()
    await extractChapter(job({ target: gpt, parts: ['First part.', 'Second part.'] }), openAiKey(), { fetch })
    expect(sent).toHaveLength(2)
    expect(messageOf(sent[1] as Sent)).toMatch(/<known-names>\nMr. Bennet\nPerson of chapter 2\n/)
  })

  it('answers bad_format for a reply that isn’t the schema', async () => {
    const { fetch } = capturing()
    expect(await extractChapter(job({ target: gpt, parts: [XRAY_JUNK] }), openAiKey(), { fetch })).toMatchObject({
      error: 'bad_format',
    })
  })

  it.each([
    [STUB_OPENAI_KEYS.rejected, 'key_rejected'],
    [STUB_OPENAI_KEYS.billing, 'billing'],
    [STUB_OPENAI_KEYS.rateLimited, 'busy'],
    [STUB_OPENAI_KEYS.refusal, 'failed'],
  ])('answers the error for a key ending %s: %s', async (ending, code) => {
    const { fetch } = capturing()
    expect(await extractChapter(job({ target: gpt }), openAiKey(ending), { fetch })).toMatchObject({ error: code })
  })

  it('answers key_rejected for a key the stub doesn’t know', async () => {
    const { fetch } = capturing()
    expect(await extractChapter(job({ target: gpt }), 'sk-test-openai-wrong', { fetch })).toMatchObject({
      error: 'key_rejected',
    })
  })
})

describe('extractChapter with Gemini', () => {
  const gemini = { provider: 'gemini', model: 'gemini-helium' } as const

  it('asks for the strict schema, not stored, and reads the entries', async () => {
    const { sent, fetch } = capturing()
    const result = await extractChapter(job({ target: gemini }), geminiKey(), { fetch })
    expect(result).toMatchObject({ model: 'gemini-helium', inputTokens: 1_200, outputTokens: 300 })
    if (!('entries' in result)) throw new Error('expected entries')
    expect(result.entries.map((e) => e.name)).toContain('Person of chapter 2')
    expect(sent[0]).toMatchObject({
      model: 'gemini-helium',
      store: false,
      system_instruction: XRAY_SYSTEM_PROMPT,
      generation_config: { max_output_tokens: 16_000, thinking_level: 'low' },
      response_format: { type: 'text', mime_type: 'application/json' },
    })
  })

  it.each([
    [STUB_GEMINI_KEYS.rejected, 'key_rejected'],
    [STUB_GEMINI_KEYS.billing, 'billing'],
    [STUB_GEMINI_KEYS.rateLimited, 'busy'],
    [STUB_GEMINI_KEYS.refusal, 'failed'],
  ])('answers the error for a key ending %s: %s', async (ending, code) => {
    const { fetch } = capturing()
    expect(await extractChapter(job({ target: gemini }), geminiKey(ending), { fetch })).toMatchObject({ error: code })
  })
})

describe('extractChapter with the reader’s endpoint', () => {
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

  const endpoint = (model = 'stub-llama', baseUrl = stub.base) => ({
    provider: 'compatible' as const,
    endpoint: { baseUrl, model, contextTokens: 32_000 },
  })

  it('asks the endpoint’s model for the schema, and reads the entries', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    const result = await extractChapter(job({ target: endpoint() }), null)
    expect(result).toMatchObject({ model: 'stub-llama', inputTokens: 900, outputTokens: 40 })
    if (!('entries' in result)) throw new Error('expected entries')
    expect(result.entries.map((e) => e.name)).toContain('Person of chapter 2')
    expect(stub.seen[from]?.body).toMatchObject({
      model: 'stub-llama',
      max_tokens: 8_000,
      response_format: { type: 'json_schema', json_schema: { name: 'xray', strict: true } },
      messages: [{ role: 'system', content: XRAY_SYSTEM_PROMPT }, { role: 'user' }],
    })
  })

  it('sends its key when one is saved', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    await extractChapter(job({ target: endpoint('stub-llama', stub.keyed) }), STUB_ENDPOINT_KEY)
    expect(stub.seen[from]?.authorization).toBe(`Bearer ${STUB_ENDPOINT_KEY}`)
  })

  it('asks for any JSON object, with the schema in the message, from an endpoint that can’t follow a schema', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    const result = await extractChapter(job({ target: endpoint(STUB_ENDPOINT_BEHAVIOURS.objectOnly) }), null)
    expect('entries' in result).toBe(true)
    expect(stub.seen.slice(from).map((s) => (s.body as Sent).response_format)).toEqual([
      expect.objectContaining({ type: 'json_schema' }),
      { type: 'json_object' },
    ])
  })

  it('answers unreachable when private addresses aren’t allowed', async () => {
    expect(await extractChapter(job({ target: endpoint() }), null)).toMatchObject({ error: 'unreachable' })
  })

  it('answers key_rejected when the endpoint refuses the key, and busy when it is down', async () => {
    config.aiEndpointPrivate = true
    expect(await extractChapter(job({ target: endpoint('stub-llama', stub.keyed) }), 'wrong')).toMatchObject({
      error: 'key_rejected',
    })
    expect(await extractChapter(job({ target: endpoint(STUB_ENDPOINT_BEHAVIOURS.down) }), null)).toMatchObject({
      error: 'busy',
    })
  })

  it('answers bad_format for a reply that isn’t the schema', async () => {
    config.aiEndpointPrivate = true
    expect(await extractChapter(job({ target: endpoint(), parts: [XRAY_JUNK] }), null)).toMatchObject({
      error: 'bad_format',
    })
  })
})
