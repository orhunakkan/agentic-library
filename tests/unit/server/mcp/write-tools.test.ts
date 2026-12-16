import { describe, expect, it } from 'vitest'
import {
  createShelfInput,
  refusalText,
  saveArticleInput,
  saveHighlightInput,
  setShelfBookInput,
  updateHighlightInput,
} from '~/server/mcp/write-tools'
import type { ApiRefusal } from '~/shared/api/v1'
import { ARTICLE_URL_PROBLEMS, WEB_FETCH_PROBLEMS } from '~/shared/articles/contract'

const ID = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'

describe('the write tools’ inputs', () => {
  it('save_highlight takes a book and its words, and no id of the caller’s', () => {
    const good = { book: 'moby-dick', text: 'Call me Ishmael.' }
    expect(saveHighlightInput.safeParse(good).success).toBe(true)
    expect(
      saveHighlightInput.safeParse({
        ...good,
        before: 'a',
        after: 'b',
        color: 'green',
        style: 'underline',
        note: null,
        tags: ['sea'],
      }).success,
    ).toBe(true)
    for (const bad of [
      { text: 'Call me Ishmael.' },
      { ...good, text: '' },
      { ...good, book: 'Moby Dick' },
      { ...good, color: 'plaid' },
      { ...good, id: ID },
    ])
      expect(saveHighlightInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })

  it('update_highlight takes a highlight’s id and at least one change', () => {
    expect(updateHighlightInput.safeParse({ id: ID, note: null }).success).toBe(true)
    expect(updateHighlightInput.safeParse({ id: ID, color: 'blue', tags: [] }).success).toBe(true)
    for (const bad of [{ id: ID }, { note: 'x' }, { id: 'nope', note: 'x' }, { id: ID, text: 'x' }])
      expect(updateHighlightInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
  })

  it('save_article takes an address alone, so an agent can’t put its own page in the library', () => {
    expect(saveArticleInput.safeParse({ url: 'https://example.com/a' }).success).toBe(true)
    expect(saveArticleInput.safeParse({ url: 'https://example.com/a', html: '<p>x</p>' }).success).toBe(false)
  })

  it('create_shelf takes a name and maybe a book; set_shelf_book a shelf, a book and which way', () => {
    expect(createShelfInput.safeParse({ name: 'Sea' }).success).toBe(true)
    expect(createShelfInput.safeParse({ name: 'Sea', book: 'moby-dick' }).success).toBe(true)
    expect(createShelfInput.safeParse({ name: 'Sea', rules: { audio: true } }).success).toBe(false)
    expect(setShelfBookInput.safeParse({ shelf: ID, book: 'moby-dick', on: false }).success).toBe(true)
    expect(setShelfBookInput.safeParse({ shelf: 'Sea', book: 'moby-dick', on: true }).success).toBe(false)
    expect(setShelfBookInput.safeParse({ shelf: ID, book: 'moby-dick' }).success).toBe(false)
  })
})

describe('refusalText', () => {
  it('lists an ambiguous passage’s places with the before and after to send', () => {
    const text = refusalText({
      error: 'passage_ambiguous',
      matches: [
        { before: 'said ', after: ' to', chapterTitle: 'One', label: 'Ch. 1 · p. 2', url: 'https://folio.test/1' },
        { before: 'a "b', after: '', chapterTitle: 'Two', label: 'Ch. 2 · p. 1', url: 'https://folio.test/2' },
      ],
    })
    expect(text).toBe(
      [
        'Those words are in the book more than once. Call save_highlight again with the before and after of the one you mean:',
        '1. Ch. 1 · p. 2, One: https://folio.test/1',
        '   before: "said ", after: " to"',
        '2. Ch. 2 · p. 1, Two: https://folio.test/2',
        '   before: "a \\"b", after: ""',
      ].join('\n'),
    )
  })

  it('names what is full and the most there may be', () => {
    const quota = (scope: Extract<ApiRefusal, { error: 'quota' }>['scope'], max: number) =>
      refusalText({ error: 'quota', scope, max })
    expect(quota('shelves', 50)).toBe('The reader has 50 shelves, the most there may be. They can delete one in Folio.')
    expect(quota('shelf_books', 2000)).toMatch(/2,000 books on their shelves/)
    expect(quota('book', 1000)).toMatch(/1,000 highlights in this book/)
    expect(quota('user', 10_000)).toMatch(/10,000 highlights/)
    expect(quota('articles', 500)).toMatch(/500 articles/)
    expect(quota('pictures', 1_000_000)).toMatch(/pictures/)
  })

  it('says when to try again after a limit, to the second and never early', () => {
    expect(refusalText({ error: 'limited', retryAt: '2026-12-16T10:00:00.250Z' })).toBe(
      'That’s as much as Folio takes in an hour. Try again after 2026-12-16T10:00:01Z.',
    )
  })

  it('has words of its own for every address and every fetch Folio refuses', () => {
    const texts = [
      ...ARTICLE_URL_PROBLEMS.map((reason) => refusalText({ error: 'invalid', reason })),
      ...WEB_FETCH_PROBLEMS.map((reason) => refusalText({ error: 'unfetchable', reason })),
    ]
    expect(texts.filter((text) => !text || text === refusalText({ error: 'failed' }))).toEqual([])
    /** An address that names a private host, and one that turned out to lead to one, are the same to an agent. */
    expect(new Set(texts).size).toBe(texts.length - 1)
  })

  it('uses the tool’s own words for what depends on the tool, and plain ones for anything else', () => {
    expect(refusalText({ error: 'not_found' }, { not_found: 'No such shelf.' })).toBe('No such shelf.')
    expect(refusalText({ error: 'failed' })).toMatch(/Try again/)
    expect(refusalText({ error: 'busy' })).toMatch(/busy/)
    expect(refusalText({ error: 'no_article' })).toMatch(/no article/)
    expect(refusalText({ error: 'article_too_large', max: 2 * 1024 * 1024 })).toMatch(/longer than Folio keeps/)
  })
})
