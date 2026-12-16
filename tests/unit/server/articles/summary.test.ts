import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { AiTarget } from '~/server/ai-call'
import { articleText, parseSummary, SUMMARY_MAX, summariseArticle } from '~/server/articles/summary'
import { ARTICLE_SUMMARY_PROMPT } from '~/server/articles/summary-prompt'
import { getConfig } from '~/server/config'
import { anthropicKey, anthropicStub, STUB_KEYS } from '../../../stubs/anthropic-stub'
import { type CompatibleStub, STUB_ENDPOINT_BEHAVIOURS, startCompatibleStub } from '../../../stubs/compatible-stub'
import { openAiKey, openAiStub } from '../../../stubs/openai-stub'
import { ARTICLE_JUNK } from '../../../stubs/prompt-stub'

const manual = (name: string) => ({ name, smart: false })
const smart = (name: string) => ({ name, smart: true })

describe('parseSummary', () => {
  it('matches a shelf the reader has in another case, keeping the reader’s spelling', () => {
    expect(parseSummary({ summary: ' A summary. ', shelves: ['ÉCONOMICS'] }, [manual('Economics')])).toEqual({
      summary: 'A summary.',
      shelves: ['Economics'],
    })
  })

  it('drops smart shelves, duplicates, names no shelf can have, and what isn’t text', () => {
    const shelves = ['Unread', 'History', 'history', '', 'x'.repeat(41), 7, null]
    expect(parseSummary({ summary: 'S.', shelves }, [smart('Unread'), manual('History')])?.shelves).toEqual(['History'])
  })

  it('keeps at most two new names, and five shelves in all', () => {
    const known = ['A', 'B', 'C', 'D'].map(manual)
    expect(parseSummary({ summary: 'S.', shelves: ['New 1', 'New 2', 'New 3', 'A'] }, known)?.shelves).toEqual([
      'New 1',
      'New 2',
      'A',
    ])
    expect(parseSummary({ summary: 'S.', shelves: ['New 1', 'New 2', 'A', 'B', 'C', 'D'] }, known)?.shelves).toEqual([
      'New 1',
      'New 2',
      'A',
      'B',
      'C',
    ])
  })

  it('drops thinking left in the summary, and control characters the database can’t store', () => {
    expect(parseSummary({ summary: '<think>Hm.</think>\nOne\u0000.\r\nTwo.', shelves: [] }, [])?.summary).toBe(
      'One.\nTwo.',
    )
  })

  it('cuts a long summary at the end of a sentence', () => {
    const sentence = 'Dr. Smith says this is a sentence of the summary. '
    const summary = parseSummary({ summary: sentence.repeat(40), shelves: [] }, [])?.summary ?? ''
    expect(summary).toBe(sentence.repeat(30).trim())
    expect(summary.length).toBeLessThanOrEqual(SUMMARY_MAX)
  })

  it('cuts a long summary with no sentence end by characters, never inside one', () => {
    const summary = parseSummary({ summary: '🙂'.repeat(2_000), shelves: [] }, [])?.summary ?? ''
    expect([...summary]).toHaveLength(SUMMARY_MAX)
    expect(summary.isWellFormed()).toBe(true)
    expect(summary.endsWith('🙂…')).toBe(true)
  })

  it.each([
    [null],
    ['text'],
    [{ summary: 'S.' }],
    [{ shelves: [] }],
    [{ summary: 3, shelves: [] }],
    [{ summary: ' <think>only this</think> ', shelves: [] }],
  ])('is null for an answer that isn’t the schema: %j', (value) => {
    expect(parseSummary(value, [])).toBeNull()
  })
})

describe('articleText', () => {
  it('keeps whole paragraphs, and stops at the end of the last that fits', () => {
    expect(articleText(['one', 'two', 'three'], 8)).toBe('one\n\ntwo')
    expect(articleText(['one', 'two', 'three'], 100)).toBe('one\n\ntwo\n\nthree')
  })

  it('fills the room with part of a long paragraph, such as a list, when little comes before it', () => {
    const text = articleText(['Intro.', 'word '.repeat(50).trim(), 'End.'], 60)
    expect(text).toMatch(/^Intro\.\n\nword .*word…$/)
    expect(text.length).toBeLessThanOrEqual(60)
    expect(text.length).toBeGreaterThan(45)
  })

  it('cuts inside the first paragraph when it alone is too long', () => {
    const text = articleText(['word '.repeat(50).trim()], 52)
    expect(text.length).toBeLessThanOrEqual(52)
    expect(text).toMatch(/word…$/)
  })
})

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

const claude: AiTarget = { provider: 'anthropic', model: 'claude-haiku-5-5' }
const gpt: AiTarget = { provider: 'openai', model: 'gpt-6.1-terra' }

const ARTICLE = {
  title: 'Tea & <Trade>',
  site: 'news.test',
  language: 'en',
  blocks: ['Tea came by sea.', 'It cost a lot.'],
  shelves: [smart('Unread'), manual('History')],
}
/** 1,000 paragraphs of 100 characters. */
const LONG = { ...ARTICLE, blocks: Array.from({ length: 1_000 }, (_, i) => `${i} `.padEnd(100, 'x')) }

/** The article text in a message, between its tags. */
const sentText = (message: string) => /<text>\n([\s\S]*)\n<\/text>/.exec(message)?.[1] ?? ''

describe('summariseArticle', () => {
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

  const endpoint = (contextTokens: number, model = 'stub-llama'): AiTarget => ({
    provider: 'compatible',
    endpoint: { baseUrl: stub.base, model, contextTokens },
  })
  const lastMessage = () => {
    const body = stub.seen.at(-1)?.body as { messages: { content: string }[] }
    return body.messages.at(-1)?.content ?? ''
  }

  it('sends Claude the title, site, language, text and manual shelves, escaped, and answers the summary', async () => {
    const { sent, fetch } = capturing()
    expect(await summariseArticle(claude, ARTICLE, anthropicKey(), { fetch })).toEqual({
      summary: 'Stub summary of “Tea & <Trade>”.',
      shelves: ['History', 'Stub shelf'],
      inputTokens: 1_600,
      outputTokens: 20,
    })
    expect(sent[0]).toMatchObject({
      system: ARTICLE_SUMMARY_PROMPT,
      output_config: { format: { type: 'json_schema' } },
    })
    const [{ content }] = (sent[0] as Sent).messages as [{ content: [{ text: string }] }]
    const message = content[0].text
    expect(message).toContain('<title>Tea &amp; &lt;Trade&gt;</title>')
    expect(message).toContain('<site>news.test</site>')
    expect(message).toContain('<language>en</language>')
    expect(message).toContain('<shelf>History</shelf>')
    expect(message).not.toContain('Unread')
    expect(sentText(message)).toBe('Tea came by sea.\n\nIt cost a lot.')
  })

  it('asks GPT to the strict schema, and sends a listed model at most 40,000 characters of text', async () => {
    const { sent, fetch } = capturing()
    expect(await summariseArticle(gpt, LONG, openAiKey(), { fetch })).toMatchObject({ summary: expect.any(String) })
    expect(sent[0]).toMatchObject({ text: { format: { name: 'article_summary', strict: true } } })
    const [{ content }] = (sent[0] as Sent).input as [{ content: [{ text: string }] }]
    const text = sentText(content[0].text)
    expect(text.length).toBeLessThanOrEqual(40_000)
    expect(text.length).toBeGreaterThan(39_000)
    expect(text.endsWith('x')).toBe(true)
  })

  it('sends a small endpoint a shorter text, the whole message within seven tenths of its context', async () => {
    config.aiEndpointPrivate = true
    expect(await summariseArticle(endpoint(4_000), LONG, null)).toMatchObject({ summary: expect.any(String) })
    /** 2,800 tokens, at 2.5 characters each. */
    expect(lastMessage().length).toBeLessThanOrEqual(7_000)
    expect(sentText(lastMessage()).length).toBeGreaterThan(6_000)
    await summariseArticle(endpoint(200_000), LONG, null)
    expect(sentText(lastMessage()).length).toBeGreaterThan(39_000)
  })

  it('answers why it stopped, with the tokens spent', async () => {
    const { fetch } = capturing()
    const junk = { ...ARTICLE, blocks: [ARTICLE_JUNK] }
    expect(await summariseArticle(claude, junk, anthropicKey(), { fetch })).toEqual({
      error: 'bad_format',
      inputTokens: 1_600,
      outputTokens: 20,
    })
    expect(await summariseArticle(claude, ARTICLE, anthropicKey(STUB_KEYS.refusal), { fetch })).toMatchObject({
      error: 'failed',
      inputTokens: 1_600,
    })
    config.aiEndpointPrivate = true
    expect(await summariseArticle(endpoint(8_000, STUB_ENDPOINT_BEHAVIOURS.down), ARTICLE, null)).toEqual({
      error: 'busy',
      inputTokens: 0,
      outputTokens: 0,
    })
  })
})
