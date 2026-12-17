import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { it } from '../../../support/server/db-test'

/** The Google Books key getConfig answers with, which each test sets; null is a server without one. */
const configured = vi.hoisted(() => ({ key: null as string | null }))

vi.mock('~/server/config.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/config.ts')>()
  const parsed = actual.parseConfig(process.env)
  return { ...actual, getConfig: () => ({ ...parsed, googleBooksApiKey: configured.key }) }
})

import { findByTitle, type TitledBook } from '~/server/book-details/by-title'
import { resetGoogleBooks } from '~/server/book-details/google-books'
import { librivoxCover, resetLibrivox, searchLibrivox } from '~/server/book-details/librivox'
import { resetOpenLibrary } from '~/server/book-details/open-library'
import { getConfig } from '~/server/config'
import { closeDb } from '~/server/db'
import { FILLED_FIELDS, type FilledField } from '~/shared/import/details'
import { googleBooksStub, STUB_GOOGLE_TITLES, STUB_VOLUMES } from '../../../stubs/google-books-stub'
import { librivoxStub, STUB_AUDIOBOOKS } from '../../../stubs/librivox-stub'
import { openLibraryStub, STUB_TITLES } from '../../../stubs/open-library-stub'
import { forgetTurns, turnAt } from '../../../support/server/pace'

afterAll(async () => {
  await closeDb()
})

/** Every address asked, in order. */
const sent: URL[] = []
const stubFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input)
  sent.push(url)
  const { openLibraryBase, openLibraryCoversBase } = getConfig()
  for (const [base, kind] of [
    [openLibraryBase, 'api'],
    [openLibraryCoversBase, 'covers'],
  ] as const)
    if (url.href.startsWith(base))
      return openLibraryStub(new Request(`http://stub/${kind}${url.href.slice(base.length)}`, init))
  if (url.hostname === 'librivox.org' || url.hostname.endsWith('archive.org')) return librivoxStub(url)
  return googleBooksStub(url)
}) as typeof fetch
const options = { fetch: stubFetch }

/** The sites asked, each once, in the order they were first asked. */
const sites = () => [
  ...new Set(
    sent.map(({ hostname }) =>
      hostname.endsWith('openlibrary.org') ? 'open-library' : /google/.test(hostname) ? 'google-books' : 'librivox',
    ),
  ),
]

beforeEach(async () => {
  configured.key = 'test-google-books-key-0123456789'
  resetOpenLibrary()
  resetGoogleBooks()
  resetLibrivox()
  await forgetTurns()
  sent.length = 0
})

const book = (more: Partial<TitledBook> = {}): TitledBook => ({
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  language: 'en',
  audioMs: null,
  ...more,
})
const find = (more?: Partial<TitledBook>, missing: readonly FilledField[] = FILLED_FIELDS) =>
  findByTitle(async () => book(more), missing, options)

const HOLMES = { title: 'The Adventures of Sherlock Holmes (Unabridged)', author: 'Arthur Conan Doyle' }

describe('an audiobook on LibriVox', () => {
  it('is the recording whose length is nearest, asked for as LibriVox writes titles', async () => {
    const { offer, problem } = await find({ ...HOLMES, audioMs: 48_600_000 })
    expect(problem).toBeNull()
    expect(offer).toMatchObject({
      source: 'librivox',
      url: 'https://librivox.org/the-adventures-of-sherlock-holmes-by-sir-arthur-conan-doyle/',
      work: null,
      title: 'Adventures of Sherlock Holmes (version 2)',
      author: 'Sir Arthur Conan Doyle',
      publishedYear: 1892,
      series: null,
      seriesNumber: null,
      cover: { source: 'librivox', info: { width: 400, height: 600 } },
    })
    expect(offer?.description).toMatch(/Ruth Golding/)
    expect(sent[0]?.searchParams.get('title')).toBe('^Adventures of Sherlock Holmes')
    expect(sites()).toEqual(['librivox'])
    expect((await find({ ...HOLMES, audioMs: 37_000_000 })).offer?.title).toBe('Adventures of Sherlock Holmes')
  })

  it('is refused at another length or by another author, and the next site is asked', async () => {
    await find({ ...HOLMES, audioMs: 43_000_000 })
    expect(sites()).toEqual(['librivox', 'open-library', 'google-books'])
    const other = await find({ ...HOLMES, author: 'Anthony Horowitz', audioMs: 48_567_000 })
    expect(other.offer?.source).not.toBe('librivox')
  })

  it('isn’t asked for a book to read', async () => {
    expect((await find()).offer?.source).toBe('open-library')
    expect(sites()).toEqual(['open-library'])
  })

  it('never follows a cover’s redirect off archive.org, and with nothing else to offer is passed over', async () => {
    const { offer, problem } = await find({
      title: STUB_AUDIOBOOKS.away,
      author: 'Ada Archer',
      audioMs: 1_000_000,
    })
    expect(offer?.source).toBe('google-books')
    expect(problem).toBe('unavailable')
    expect(sent.map((url) => url.hostname)).not.toContain('evil.example')
    const before = sent.length
    expect(await librivoxCover('https://evil.example/a.jpg', options)).toEqual({ ok: false, problem: 'unavailable' })
    expect(sent).toHaveLength(before)
  })
})

describe('asking LibriVox', () => {
  it('never writes a title to the log, which a cover’s address holds too', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const failing = { fetch: (async () => new Response('Error', { status: 500 })) as typeof fetch }
      await librivoxCover('https://archive.org/download/Covers/Adventures_Sherlock_Holmes.jpg', failing)
      await searchLibrivox('Sherlock Holmes', failing)
      const lines = logged.mock.calls.map((call) => call.join(' '))
      expect(lines).toHaveLength(2)
      expect(lines.join('\n')).not.toMatch(/holmes/i)
    } finally {
      logged.mockRestore()
    }
  })

  it('reads a 404 as no matches, and keeps that for an hour too', async () => {
    expect(await searchLibrivox('No Such Audiobook', options)).toEqual({ ok: true, value: [] })
    expect(await searchLibrivox('No Such Audiobook', options)).toEqual({ ok: true, value: [] })
    expect(sent).toHaveLength(1)
  })

  it('sends a title with straight quotes, and none of its subtitle', async () => {
    await searchLibrivox('Alice’s Adventures in Wonderland: A “Retelling”', options)
    expect(sent[0]?.searchParams.get('title')).toBe("^Alice's Adventures in Wonderland")
  })

  it('is unavailable when it answers with a web page or an error, and busy when its turn is too far away', async () => {
    expect(await searchLibrivox(STUB_AUDIOBOOKS.page, options)).toEqual({ ok: false, problem: 'unavailable' })
    expect(await searchLibrivox(STUB_AUDIOBOOKS.down, options)).toEqual({ ok: false, problem: 'unavailable' })
    await turnAt('librivox', Date.now() + 6000)
    const asked = sent.length
    expect(await searchLibrivox('Emma', options)).toEqual({ ok: false, problem: 'busy' })
    expect(sent).toHaveLength(asked)
  })
})

describe('a lookup that goes on', () => {
  const unknown = { title: STUB_TITLES.none, author: 'Grace Tester' }

  it('asks no further site once the book may not be looked up any more', async () => {
    const readBook = async () => (sent.length ? null : book({ ...unknown, audioMs: 1000 }))
    expect(await findByTitle(readBook, FILLED_FIELDS, options)).toEqual({ offer: null, problem: null })
    expect(sites()).toEqual(['librivox'])
  })

  it('sends nothing once its time is up', async () => {
    const late = { ...options, signal: AbortSignal.abort() }
    const found = await findByTitle(async () => book({ ...unknown, audioMs: 1000 }), FILLED_FIELDS, late)
    expect(found).toEqual({ offer: null, problem: 'unavailable' })
    expect(sent).toEqual([])
  })
})

describe('a book on Open Library', () => {
  it('is found without its subtitle, by its edition’s title and its author’s other name', async () => {
    const { offer } = await find({ title: 'Sapiens: A Brief History of Humankind', author: 'Harari, Yuval Noah' })
    expect(offer).toMatchObject({
      source: 'open-library',
      url: 'https://openlibrary.org/works/OL17075811W',
      work: 'OL17075811W',
      title: 'Sapiens: A Brief History of Humankind',
      author: 'Yuval Noah Harari',
      publishedYear: 2011,
      description: 'About the work OL17075811W.',
      cover: { source: 'open-library' },
    })
    expect(offer).not.toHaveProperty('publisher')
    expect(sent[0]?.searchParams.get('title')).toBe('Sapiens')
  })

  it('is the exact title before one that is only close', async () => {
    const { offer } = await find({ title: STUB_TITLES.two, author: 'Archer, Ada' })
    expect(offer).toMatchObject({ work: 'OL407W', title: STUB_TITLES.two })
  })

  it('is shown with the work’s subtitle, and refused for another, when its edition has none', async () => {
    configured.key = null
    const { offer } = await find({ title: STUB_TITLES.retold, author: 'Ada Archer' })
    expect(offer?.title).toBe(`${STUB_TITLES.retold}: A Graphic History`)
    expect((await find({ title: `${STUB_TITLES.retold}: A Brief History`, author: 'Ada Archer' })).offer).toBeNull()
  })

  it('is refused by another author', async () => {
    configured.key = null
    expect(await find({ author: 'Seth Someone' })).toEqual({ offer: null, problem: null })
    expect(await find({ author: '' })).toEqual({ offer: null, problem: null })
  })

  it('is fetched only for what the book lacks', async () => {
    const { offer } = await find({}, ['description', 'year'])
    expect(offer).toMatchObject({ cover: null, description: expect.stringMatching(/^Pride and Prejudice/) })
    expect(sent.map((url) => url.pathname)).toEqual(['/search.json', '/works/OL66554W.json'])
  })
})

describe('a book on Google Books', () => {
  it('is asked for last, when Open Library’s match has neither a cover nor a description', async () => {
    const { offer, problem } = await find({ title: STUB_TITLES.bare, author: 'Ada Archer', language: 'en-GB' })
    expect(problem).toBeNull()
    expect(offer).toMatchObject({
      source: 'google-books',
      url: `https://books.google.com/books?id=${STUB_VOLUMES.full}`,
      work: null,
      title: STUB_TITLES.bare,
      author: 'Ada Archer',
      publishedYear: 2019,
      cover: { source: 'google-books' },
    })
    expect(sites()).toEqual(['open-library', 'google-books'])
  })

  it('is asked when Open Library is down, whose problem is kept', async () => {
    const { offer, problem } = await find({ title: STUB_TITLES.error, author: 'Grace Tester' })
    expect(offer).toMatchObject({ source: 'google-books', author: 'Grace Tester' })
    expect(problem).toBe('unavailable')
  })

  it('is refused in another language', async () => {
    const german = { title: STUB_GOOGLE_TITLES.german, author: 'Ada Archer' }
    expect((await find(german)).offer).toBeNull()
    expect((await find({ ...german, language: 'de-AT' })).offer?.source).toBe('google-books')
  })

  it('is never asked for without a key', async () => {
    configured.key = null
    expect(await find({ title: STUB_TITLES.none, author: 'Ada Archer' })).toEqual({ offer: null, problem: null })
    expect(sites()).toEqual(['open-library'])
  })
})
