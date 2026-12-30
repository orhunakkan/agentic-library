import { describe, expect, it } from 'vitest'
import { encodeCursor } from '~/server/api/cursor'
import { getConfig } from '~/server/config'
import { jsonResult, NO_BOOK, toolError } from '~/server/mcp/tool'
import {
  askInput,
  askResult,
  bookInput,
  cardsInput,
  cardsQueryOf,
  highlightsInput,
  highlightsQueryOf,
  searchHitsOf,
  searchInput,
  searchLibraryInput,
} from '~/server/mcp/tools'
import { privateBookSlug } from '~/shared/content/book-slug'

const ID = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'
const cursor = encodeCursor({ at: '2026-12-02T09:30:00.5Z', id: ID })

describe('bookInput', () => {
  it('takes a catalogue slug or a private book id', () => {
    expect(bookInput.safeParse({ book: 'pride-and-prejudice' }).success).toBe(true)
    expect(bookInput.safeParse({ book: privateBookSlug(ID) }).success).toBe(true)
  })

  it('refuses a missing book, one that is no book id, and a field it doesn’t know', () => {
    expect(bookInput.safeParse({}).success).toBe(false)
    expect(bookInput.safeParse({ book: 'Pride and Prejudice' }).success).toBe(false)
    expect(bookInput.safeParse({ book: 'u-not-a-uuid' }).success).toBe(false)
    expect(bookInput.safeParse({ book: 7 }).success).toBe(false)
    expect(bookInput.safeParse({ book: 'pride-and-prejudice', page: 2 }).success).toBe(false)
  })
})

describe('searchInput', () => {
  it('takes a book and a query of 1 to 120 characters', () => {
    expect(searchInput.safeParse({ book: 'pride-and-prejudice', query: 'Netherfield' }).success).toBe(true)
    expect(searchInput.safeParse({ book: 'pride-and-prejudice', query: 'x'.repeat(120) }).success).toBe(true)
  })

  it('refuses an empty or blank query, one over 120 characters, and a missing book', () => {
    for (const bad of [
      { book: 'pride-and-prejudice', query: '' },
      { book: 'pride-and-prejudice', query: '   ' },
      { book: 'pride-and-prejudice', query: 'x'.repeat(121) },
      { query: 'Netherfield' },
      { book: 'pride-and-prejudice' },
    ])
      expect(searchInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })
})

describe('searchLibraryInput', () => {
  it('takes a query of 1 to 120 characters, the kinds to look in and a limit of 1 to 20 for each', () => {
    for (const good of [
      { query: 'whale' },
      { query: 'x'.repeat(120) },
      { query: 'whale', kinds: ['text', 'highlights', 'cards', 'notes'] },
      { query: 'whale', kinds: ['notes'], limit: 1 },
      { query: 'whale', limit: 20 },
    ])
      expect(searchLibraryInput.safeParse(good).success, JSON.stringify(good)).toBe(true)
  })

  it('refuses a blank or long query, no kinds at all, a kind it doesn’t know, and a limit past 20', () => {
    for (const bad of [
      {},
      { query: ' ' },
      { query: 'x'.repeat(121) },
      { query: 'whale', kinds: [] },
      { query: 'whale', kinds: ['journal'] },
      { query: 'whale', limit: 0 },
      { query: 'whale', limit: 21 },
      { query: 'whale', book: 'moby-dick' },
    ])
      expect(searchLibraryInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })
})

describe('searchHitsOf', () => {
  it('joins each snippet’s parts into text and makes its link absolute', () => {
    expect(
      searchHitsOf([
        {
          href: '/read/pride-and-prejudice/chapter-1/2',
          chapterTitle: 'Chapter 1',
          page: 2,
          snippet: [
            { text: '… let at last, ', hit: false },
            { text: 'Netherfield', hit: true },
            { text: ' Park is let…', hit: false },
          ],
        },
      ]),
    ).toEqual({
      hits: [
        {
          chapterTitle: 'Chapter 1',
          page: 2,
          snippet: '… let at last, Netherfield Park is let…',
          url: `${getConfig().appOrigin}/read/pride-and-prejudice/chapter-1/2`,
        },
      ],
    })
  })
})

describe('askInput', () => {
  it('takes a book and a question of 1 to 2,000 characters', () => {
    expect(askInput.safeParse({ book: 'pride-and-prejudice', question: 'Why is Darcy proud?' }).success).toBe(true)
    expect(askInput.safeParse({ book: 'pride-and-prejudice', question: 'x'.repeat(2_000) }).success).toBe(true)
  })

  it('refuses a blank question, one over 2,000 characters, and anything that would widen what Ask reads', () => {
    for (const bad of [
      { book: 'pride-and-prejudice', question: ' ' },
      { book: 'pride-and-prejudice', question: 'x'.repeat(2_001) },
      { book: 'pride-and-prejudice', question: 'Why?', wholeBook: true },
      { book: 'pride-and-prejudice', question: 'Why?', position: { chapter: 'chapter-61', page: 1 } },
    ])
      expect(askInput.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false)
  })
})

describe('askResult', () => {
  const origin = getConfig().appOrigin

  it('answers the text, then each cited page as a label: url line', () => {
    const citations = [
      { label: 'Ch. 3 · p. 2', url: `${origin}/read/pride-and-prejudice/chapter-3/2`, citedText: 'He was proud' },
      { label: 'Ch. 3 · p. 3', url: `${origin}/read/pride-and-prejudice/chapter-3/3`, citedText: 'Disagreeable' },
    ]
    const result = askResult({ ok: true, text: 'Because of his rank.', citations })
    expect(result.isError).toBeUndefined()
    expect(result.content).toEqual([
      {
        type: 'text',
        text: `Because of his rank.\n\nCited pages:\nCh. 3 · p. 2: ${origin}/read/pride-and-prejudice/chapter-3/2\nCh. 3 · p. 3: ${origin}/read/pride-and-prejudice/chapter-3/3`,
      },
    ])
    expect(result.structuredContent).toEqual({ text: 'Because of his rank.', citations })
  })

  it('answers the text alone when nothing is cited', () => {
    expect(askResult({ ok: true, text: 'Because.', citations: [] }).content).toEqual([
      { type: 'text', text: 'Because.' },
    ])
  })

  const refusal = (over: Partial<Extract<Parameters<typeof askResult>[0], { ok: false }>>) =>
    askResult({ ok: false, refusal: 'failed', provider: null, ...over })

  it('says what to do with no key, no saved place, or the hour’s questions spent', () => {
    expect(refusal({ refusal: 'no_key', provider: 'anthropic' })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'Save an Anthropic, OpenAI or Gemini key in Folio under API keys first.' }],
    })
    expect(refusal({ refusal: 'no_place' }).content).toEqual([
      { type: 'text', text: 'Open this book in Folio first. Ask only reads up to your place.' },
    ])
    expect(refusal({ refusal: 'limit', retryAt: new Date('2026-12-02T14:05:31.250Z') }).content).toEqual([
      { type: 'text', text: 'You’ve asked 60 questions this hour. Try again after 2026-12-02T14:05:32Z.' },
    ])
  })

  it('says what the provider’s failure means as the Ask panel does, naming the provider', () => {
    const text = (over: Parameters<typeof refusal>[0]) => refusal(over).content[0]
    expect(text({ refusal: 'key_rejected', provider: 'anthropic' })).toEqual({
      type: 'text',
      text: 'Anthropic rejected your API key. Update it on the API keys page in Folio.',
    })
    expect(text({ refusal: 'key_rejected', provider: 'openai' })).toMatchObject({
      text: expect.stringMatching(/^OpenAI rejected/),
    })
    expect(text({ refusal: 'billing', provider: 'anthropic' })).toMatchObject({
      text: 'Anthropic couldn’t bill your account. Check your plan or credits in the Claude Console.',
    })
    expect(text({ refusal: 'billing', provider: 'openai' })).toMatchObject({
      text: 'OpenAI couldn’t bill your account. Check your billing and credits on the OpenAI platform.',
    })
    expect(text({ refusal: 'billing', provider: 'gemini' })).toMatchObject({
      text: 'Gemini couldn’t bill your account. Check your billing in Google AI Studio.',
    })
    expect(text({ refusal: 'too_long', provider: 'gemini' })).toMatchObject({
      text: 'This book is too long for Ask on Gemini for now.',
    })
    expect(text({ refusal: 'busy', provider: 'openai' })).toMatchObject({
      text: 'OpenAI is busy. Try again in a moment.',
    })
    expect(text({ refusal: 'too_long', provider: 'anthropic' })).toMatchObject({
      text: 'This book is too long for Ask for now.',
    })
    expect(text({ refusal: 'refusal', provider: 'anthropic' })).toMatchObject({
      text: 'Claude couldn’t answer that question.',
    })
    expect(text({ refusal: 'refusal', provider: 'openai' })).toMatchObject({
      text: 'GPT couldn’t answer that question.',
    })
    expect(text({ refusal: 'failed', provider: 'anthropic' })).toMatchObject({
      text: 'Couldn’t get an answer. Try again.',
    })
    expect(text({ refusal: 'not_found' })).toMatchObject({ text: NO_BOOK })
    expect(text({ refusal: 'invalid' })).toMatchObject({
      text: 'Ask the question in words, in 2,000 characters at most.',
    })
  })

  it('says what the reader’s own endpoint’s failure means, naming it as theirs', () => {
    const text = (over: Parameters<typeof refusal>[0]) => refusal(over).content[0]
    expect(text({ refusal: 'no_key', provider: 'compatible' })).toMatchObject({
      text: 'Save your own endpoint in Folio under API keys first.',
    })
    expect(text({ refusal: 'unreachable', provider: 'compatible' })).toMatchObject({
      text: 'Folio couldn’t reach your endpoint. Check that it’s running and that the Folio server can reach it.',
    })
    expect(text({ refusal: 'too_long', provider: 'compatible' })).toMatchObject({
      text: 'That’s more than your endpoint’s model can read at once. Raise its context size on the API keys page in Folio, or ask about less.',
    })
    expect(text({ refusal: 'too_long', provider: 'openai' })).toMatchObject({
      text: 'This book is too long for Ask on OpenAI for now.',
    })
    expect(text({ refusal: 'key_rejected', provider: 'compatible' })).toMatchObject({
      text: 'Your endpoint rejected your API key. Update it on the API keys page in Folio.',
    })
    expect(text({ refusal: 'refusal', provider: 'compatible' })).toMatchObject({
      text: 'Your model couldn’t answer that question.',
    })
  })
})

describe('highlightsInput', () => {
  it('takes nothing, or a book, an ISO time with its offset, a cursor and a limit of 1 to 200', () => {
    expect(highlightsInput.safeParse({}).success).toBe(true)
    expect(
      highlightsInput.safeParse({
        book: 'pride-and-prejudice',
        updatedAfter: '2026-12-01T08:00:00.250+01:00',
        cursor,
        limit: 200,
      }).success,
    ).toBe(true)
  })

  it('refuses a time with no offset or that names no real moment, a cursor it didn’t make, and a limit out of range', () => {
    for (const bad of [
      { updatedAfter: '2026-12-01T08:00:00' },
      { updatedAfter: '2026-02-30T08:00:00Z' },
      { updatedAfter: 'yesterday' },
      { cursor: 'abc' },
      { limit: 0 },
      { limit: 201 },
      { limit: 1.5 },
      { limit: '10' },
      { book: 'Not A Slug' },
      { due: true },
    ])
      expect(highlightsInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })
})

describe('cardsInput', () => {
  it('takes nothing, or a book, due, a cursor and a limit', () => {
    expect(cardsInput.safeParse({}).success).toBe(true)
    expect(cardsInput.safeParse({ book: 'pride-and-prejudice', due: true, cursor, limit: 1 }).success).toBe(true)
  })

  it('refuses due that isn’t a boolean, a bad cursor or limit, and a field it doesn’t know', () => {
    for (const bad of [{ due: 'true' }, { cursor: 'zzz' }, { limit: 500 }, { updatedAfter: '2026-12-01T08:00:00Z' }])
      expect(cardsInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })
})

describe('highlightsQueryOf', () => {
  it('reads a tool’s input as the public API reads the same query, with its defaults', () => {
    expect(highlightsQueryOf({})).toEqual({ book: null, updatedAfter: null, cursor: null, limit: 100 })
    expect(
      highlightsQueryOf({
        book: 'pride-and-prejudice',
        updatedAfter: '2026-12-01T08:00:00.250+01:00',
        cursor,
        limit: 5,
      }),
    ).toEqual({
      book: 'pride-and-prejudice',
      updatedAfter: '2026-12-01T07:00:00.250Z',
      cursor: { at: '2026-12-02T09:30:00.5Z', id: ID },
      limit: 5,
    })
  })
})

describe('cardsQueryOf', () => {
  it('reads a tool’s input as the public API reads the same query, with its defaults', () => {
    expect(cardsQueryOf({})).toEqual({ book: null, due: false, cursor: null, limit: 100 })
    expect(cardsQueryOf({ book: privateBookSlug(ID), due: true, limit: 3 })).toEqual({
      book: privateBookSlug(ID),
      due: true,
      cursor: null,
      limit: 3,
    })
  })
})

describe('the queries for input that skipped the schema', () => {
  it('throws rather than read a query the public API refuses', () => {
    expect(() => highlightsQueryOf({ limit: 0 })).toThrow('highlights input')
    expect(() => cardsQueryOf({ cursor: 'not a cursor' })).toThrow('cards input')
  })
})

describe('jsonResult', () => {
  it('answers the data as JSON text and as structured content', () => {
    const data = { items: [{ book: 'pride-and-prejudice', title: 'Pride and Prejudice' }], next: null }
    const result = jsonResult(data)
    expect(result.structuredContent).toEqual(data)
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(data) }])
    expect(result.isError).toBeUndefined()
  })
})

describe('toolError', () => {
  it('answers plain text marked as an error, so the agent can read it and recover', () => {
    expect(toolError(NO_BOOK)).toEqual({
      content: [{ type: 'text', text: 'No book with that id in this library.' }],
      isError: true,
    })
  })
})
