import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type AiCall, type AiTarget, askOnce, modelOf } from '~/server/ai-call'
import { getConfig } from '~/server/config'
import { NOTE_CARDS_PROMPT, NOTE_CARDS_SCHEMA, NOTE_SUMMARY_PROMPT } from '~/server/notes/ai-prompt'
import { anthropicKey, STUB_KEYS } from '../../stubs/anthropic-stub'
import { type CompatibleStub, STUB_ENDPOINT_BEHAVIOURS, startCompatibleStub } from '../../stubs/compatible-stub'
import { geminiKey, STUB_GEMINI_KEYS } from '../../stubs/gemini-stub'
import { capturingAi, openAiKey, STUB_OPENAI_KEYS } from '../../stubs/openai-stub'

/** A fetch to the Anthropic, OpenAI and Gemini stubs that keeps each body it sends. */
const capturing = () => capturingAi(getConfig().openAiApiBase, getConfig().geminiApiBase)

const claude: AiTarget = { provider: 'anthropic', model: 'claude-haiku-5-5' }
const gpt: AiTarget = { provider: 'openai', model: 'gpt-6.1-terra' }
const gemini: AiTarget = { provider: 'gemini', model: 'gemini-helium' }

/** A note's summary, as plain text, and its cards, to a schema: the stubs answer both. */
const PLAIN: AiCall = { system: NOTE_SUMMARY_PROMPT, text: '<page n="1">\nOne\n</page>', maxTokens: 2_000 }
const TO_SCHEMA: AiCall = {
  system: NOTE_CARDS_PROMPT,
  text: 'One',
  schema: { name: 'note_cards', schema: NOTE_CARDS_SCHEMA },
  maxTokens: 4_000,
}
const SUMMARY = 'Stub summary of 1 pages.\n\n- Stub point'

describe('askOnce', () => {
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

  const endpoint = (model = 'stub-llama'): AiTarget => ({
    provider: 'compatible',
    endpoint: { baseUrl: stub.base, model, contextTokens: 32_000 },
  })

  it('asks Claude, and answers its text with the tokens spent', async () => {
    const { sent, fetch } = capturing()
    expect(await askOnce(claude, PLAIN, anthropicKey(), { log: 'test', fetch })).toEqual({
      text: SUMMARY,
      inputTokens: 1_600,
      outputTokens: 20,
    })
    expect(sent[0]).toMatchObject({ model: 'claude-haiku-5-5', system: NOTE_SUMMARY_PROMPT, max_tokens: 2_000 })
  })

  it('asks GPT to the strict schema, with room for its reasoning', async () => {
    const { sent, fetch } = capturing()
    expect(await askOnce(gpt, TO_SCHEMA, openAiKey(), { log: 'test', fetch })).toMatchObject({
      text: expect.stringContaining('Stub note card 1?'),
    })
    expect(sent[0]).toMatchObject({
      model: 'gpt-6.1-terra',
      store: false,
      max_output_tokens: 8_000,
      text: { format: { type: 'json_schema', name: 'note_cards', strict: true } },
    })
  })

  it('asks Gemini to the strict schema, with room for its thinking, and handles image input', async () => {
    const { sent, fetch } = capturing()
    expect(await askOnce(gemini, TO_SCHEMA, geminiKey(), { log: 'test', fetch })).toMatchObject({
      text: expect.stringContaining('Stub note card 1?'),
      inputTokens: 1_200,
      outputTokens: 20,
    })
    expect(sent[0]).toMatchObject({
      model: 'gemini-helium',
      store: false,
      generation_config: { max_output_tokens: 8_000, thinking_level: 'low' },
      response_format: { type: 'text', mime_type: 'application/json' },
    })
    const withImage: AiCall = { ...PLAIN, png: new Uint8Array([1, 2, 3]) }
    expect(await askOnce(gemini, withImage, geminiKey(), { log: 'test', fetch })).toMatchObject({
      text: SUMMARY,
    })
    expect(sent[1]?.input).toEqual([
      { type: 'image', mime_type: 'image/png', data: 'AQID' },
      { type: 'text', text: PLAIN.text },
    ])
  })

  it('asks the reader’s endpoint through the guarded fetch, without a key when none is saved', async () => {
    config.aiEndpointPrivate = true
    const from = stub.seen.length
    expect(await askOnce(endpoint(), PLAIN, null, { log: 'test' })).toEqual({
      text: SUMMARY,
      inputTokens: 900,
      outputTokens: 40,
    })
    expect(stub.seen[from]).toMatchObject({ authorization: null, body: { model: 'stub-llama' } })
  })

  it.each([
    [claude, anthropicKey(STUB_KEYS.rejected), 'key_rejected'],
    [claude, anthropicKey(STUB_KEYS.billing), 'billing'],
    [gpt, openAiKey(STUB_OPENAI_KEYS.rateLimited), 'busy'],
    [gemini, geminiKey(STUB_GEMINI_KEYS.rejected), 'key_rejected'],
    [gemini, geminiKey(STUB_GEMINI_KEYS.billing), 'billing'],
    [gemini, geminiKey(STUB_GEMINI_KEYS.rateLimited), 'busy'],
  ] as const)('maps a provider’s error as Ask does: %o with %s is %s', async (target, key, error) => {
    const { fetch } = capturing()
    expect(await askOnce(target, PLAIN, key, { log: 'test', fetch })).toEqual({ error })
  })

  it('maps an endpoint it can’t reach, and one that is down', async () => {
    expect(await askOnce(endpoint(), PLAIN, null, { log: 'test' })).toEqual({ error: 'unreachable' })
    config.aiEndpointPrivate = true
    expect(await askOnce(endpoint(STUB_ENDPOINT_BEHAVIOURS.down), PLAIN, null, { log: 'test' })).toEqual({
      error: 'busy',
    })
  })

  it('answers null text for a model that declined, with the tokens it spent', async () => {
    const { fetch } = capturing()
    expect(await askOnce(claude, PLAIN, anthropicKey(STUB_KEYS.refusal), { log: 'test', fetch })).toMatchObject({
      text: null,
      inputTokens: 1_600,
    })
    expect(await askOnce(gpt, PLAIN, openAiKey(STUB_OPENAI_KEYS.refusal), { log: 'test', fetch })).toMatchObject({
      text: null,
    })
    expect(await askOnce(gemini, PLAIN, geminiKey(STUB_GEMINI_KEYS.refusal), { log: 'test', fetch })).toMatchObject({
      text: null,
    })
  })

  it('lets the caller name an error of its own first', async () => {
    config.aiEndpointPrivate = true
    const onError = vi.fn(() => 'mine' as const)
    expect(await askOnce(endpoint(STUB_ENDPOINT_BEHAVIOURS.down), PLAIN, null, { log: 'test', onError })).toEqual({
      error: 'mine',
    })
    expect(onError).toHaveBeenCalledOnce()
  })

  it('logs a failure it has no code for under the caller’s name, and not one the caller stopped', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = (async () => {
      throw new TypeError('broken')
    }) as typeof globalThis.fetch
    expect(await askOnce(claude, PLAIN, null, { log: 'my call' })).toEqual({ error: 'failed' })
    expect(logged.mock.calls.flat().join('\n')).toContain('my call')
    logged.mockClear()
    const signal = AbortSignal.abort()
    expect(await askOnce(claude, PLAIN, anthropicKey(), { log: 'my call', fetch: broken, signal })).toEqual({
      error: 'failed',
    })
    expect(logged).not.toHaveBeenCalled()
  })
})

describe('modelOf', () => {
  it('is the listed model’s id, or the name of the endpoint’s model', () => {
    expect(modelOf(claude)).toBe('claude-haiku-5-5')
    expect(
      modelOf({ provider: 'compatible', endpoint: { baseUrl: 'http://x/v1', model: 'llama', contextTokens: 8_000 } }),
    ).toBe('llama')
  })
})
