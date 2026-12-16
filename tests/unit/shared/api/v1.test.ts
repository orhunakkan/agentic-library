import { describe, expect, it } from 'vitest'
import {
  apiBookDetailSchema,
  apiBookSchema,
  apiCardSchema,
  apiErrorBodySchema,
  apiHighlightSchema,
  apiLimitedSchema,
  apiNoteDetailSchema,
  apiNoteSchema,
  apiPage,
  apiProgressSchema,
  apiTokenCreatedSchema,
  apiTokenListSchema,
  apiTokenRevokedSchema,
} from '~/shared/api/v1'

const AT = '2026-11-02T10:00:00.000Z'
const URL_OF = (path: string) => `https://folio.test${path}`

const PLACE = { label: 'Page 3', chapterTitle: 'One', url: URL_OF('/read/a/3'), at: AT, device: 'Laptop' }

const BOOK = {
  book: 'pride-and-prejudice',
  source: 'catalogue',
  kind: 'book',
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  language: 'en',
  addedAt: null,
  url: URL_OF('/books/pride-and-prejudice'),
  articleUrl: null,
  archivedAt: null,
  place: PLACE,
  finishedAt: null,
  highlights: 2,
  cards: 0,
}

const HIGHLIGHT = {
  id: '3f1c8a52-8f0e-4a51-9a39-0d7c1b2e4f60',
  book: 'pride-and-prejudice',
  bookTitle: 'Pride and Prejudice',
  text: 'It is a truth universally acknowledged',
  note: null,
  tags: ['opening'],
  color: 'yellow',
  style: 'underline',
  chapterTitle: 'Chapter 1',
  label: '1',
  url: URL_OF('/read/pride-and-prejudice/1'),
  createdAt: AT,
  updatedAt: AT,
}

const CARD = {
  id: '3f1c8a52-8f0e-4a51-9a39-0d7c1b2e4f61',
  book: 'pride-and-prejudice',
  bookTitle: 'Pride and Prejudice',
  front: 'Who?',
  back: 'Elizabeth',
  box: 0,
  dueAt: AT,
  reviewedAt: null,
  createdAt: AT,
  url: null,
}

const NOTE = {
  id: '3f1c8a52-8f0e-4a51-9a39-0d7c1b2e4f62',
  title: null,
  revision: 1,
  pageCount: 1,
  createdAt: AT,
  updatedAt: AT,
  url: URL_OF('/account/notes/3f1c8a52-8f0e-4a51-9a39-0d7c1b2e4f62'),
}

const TOKEN = {
  id: '3f1c8a52-8f0e-4a51-9a39-0d7c1b2e4f63',
  name: 'My script',
  createdAt: AT,
  lastUsedAt: null,
  expiresAt: AT,
  scope: 'read',
  current: true,
}

describe('the public API’s schemas', () => {
  it('accept each answer the API gives', () => {
    expect(apiPage(apiBookSchema).parse({ items: [BOOK], next: null })).toEqual({ items: [BOOK], next: null })
    expect(apiBookDetailSchema.parse({ ...BOOK, chapters: [{ title: 'One', url: URL_OF('/read/a/1') }] })).toBeTruthy()
    expect(apiProgressSchema.parse({ book: 'a', bookTitle: 'A', ...PLACE })).toBeTruthy()
    expect(apiPage(apiHighlightSchema).parse({ items: [HIGHLIGHT], next: 'abc' }).next).toBe('abc')
    expect(apiPage(apiCardSchema).parse({ items: [CARD], next: null })).toBeTruthy()
    expect(apiPage(apiNoteSchema).parse({ items: [NOTE], next: null })).toBeTruthy()
    const page = {
      version: 1,
      strokes: [
        { tool: 'pen', color: 'ink', width: 'fine', points: [10, 20, 50] },
        { tool: 'highlighter', color: 'pink', width: 'bold', points: [1, 2, 3, 4, 5, 6] },
      ],
      template: 'grid',
    }
    const lined = { ...page, template: 'lined' }
    expect(apiNoteDetailSchema.parse({ ...NOTE, pages: [page, lined] }).pages).toEqual([page, lined])
  })

  it('refuse a note page without a template, or with one Folio doesn’t have', () => {
    const page = { version: 1, strokes: [] }
    expect(apiNoteDetailSchema.safeParse({ ...NOTE, pages: [page] }).success).toBe(false)
    expect(apiNoteDetailSchema.safeParse({ ...NOTE, pages: [{ ...page, template: 'planner' }] }).success).toBe(false)
  })

  it('accept the token endpoints’ answers', () => {
    expect(apiTokenListSchema.parse({ tokens: [TOKEN] })).toBeTruthy()
    expect(
      apiTokenCreatedSchema.parse({
        token: 'folio_at_x',
        tokenType: 'Bearer',
        expiresAt: AT,
        id: TOKEN.id,
        name: 'My script',
        scope: 'write',
      }),
    ).toBeTruthy()
    expect(apiTokenRevokedSchema.parse({ revoked: true })).toEqual({ revoked: true })
  })

  it('accept the error bodies, with the time to try again when limited', () => {
    expect(apiErrorBodySchema.parse({ error: 'not_found' })).toEqual({ error: 'not_found' })
    expect(apiLimitedSchema.parse({ error: 'limited', retryAt: AT })).toEqual({ error: 'limited', retryAt: AT })
    expect(apiErrorBodySchema.safeParse({ error: 'teapot' }).success).toBe(false)
  })

  it('refuse a field the schema doesn’t name, so an answer can’t outgrow its description', () => {
    expect(apiBookSchema.safeParse({ ...BOOK, rating: 5 }).success).toBe(false)
    expect(apiBookDetailSchema.safeParse({ ...BOOK, chapters: [], rating: 5 }).success).toBe(false)
    expect(apiProgressSchema.safeParse({ book: 'a', bookTitle: 'A', ...PLACE, extra: 1 }).success).toBe(false)
    expect(apiTokenListSchema.safeParse({ tokens: [{ ...TOKEN, ip: null }] }).success).toBe(false)
  })

  it('refuse a missing field, a bad time, a relative link and a colour or style outside its list', () => {
    const { cards: _, ...noCards } = BOOK
    expect(apiBookSchema.safeParse(noCards).success).toBe(false)
    expect(apiHighlightSchema.safeParse({ ...HIGHLIGHT, createdAt: 'yesterday' }).success).toBe(false)
    expect(apiNoteSchema.safeParse({ ...NOTE, url: '/account/notes/x' }).success).toBe(false)
    expect(apiHighlightSchema.safeParse({ ...HIGHLIGHT, color: 'orange' }).success).toBe(false)
    expect(apiHighlightSchema.safeParse({ ...HIGHLIGHT, style: 'wavy' }).success).toBe(false)
  })
})
