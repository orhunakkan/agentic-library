import { describe, expect, it } from 'vitest'
import { readHref, readLabel } from '~/client/features/player/read-link'
import type { RecentReading } from '~/client/features/reader/continue-reading'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')

const place = (href: string): RecentReading => ({
  bookSlug: 'my-ebook',
  bookTitle: 'Heard',
  chapterTitle: 'Chapter One',
  href,
  at: 1,
})

describe('readLabel', () => {
  it('reads "Go to page" for a page of the audiobook’s own book', () => {
    expect(english._(readLabel('/read/moby-dick/loomings', 'moby-dick'))).toBe('Go to page')
  })

  it('reads "Read this chapter" for a chapter of another book', () => {
    expect(english._(readLabel('/read/my-ebook/one', 'my-audiobook'))).toBe('Read this chapter')
  })

  it('reads "Go to page" for an address that isn’t the reader’s', () => {
    expect(english._(readLabel('/library/x', 'my-audiobook'))).toBe('Go to page')
  })

  it('is translated in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const texts = [readLabel('/read/moby-dick/loomings', 'moby-dick'), readLabel('/read/my-ebook/one', 'my-audiobook')]
    expect(untranslatedWords(texts.map((message) => pseudo._(message)))).toEqual([])
  })
})

describe('readHref', () => {
  it('opens the page itself when there is no saved place', () => {
    expect(readHref('/read/my-ebook/one', () => null)).toBe('/read/my-ebook/one')
  })

  it('opens the reader’s saved page when it is in the same chapter', () => {
    expect(readHref('/read/my-ebook/one', () => place('/read/my-ebook/one/4'))).toBe('/read/my-ebook/one/4')
    expect(readHref('/read/my-ebook/one', () => place('/read/my-ebook/one'))).toBe('/read/my-ebook/one')
  })

  it('looks up the saved place of the book the link opens', () => {
    const saved = (slug: string) => (slug === 'my-ebook' ? place('/read/my-ebook/one/4') : null)
    expect(readHref('/read/my-ebook/one', saved)).toBe('/read/my-ebook/one/4')
  })

  it('opens the chapter’s first page when the saved page is in another chapter', () => {
    expect(readHref('/read/my-ebook/one', () => place('/read/my-ebook/two/3'))).toBe('/read/my-ebook/one')
    expect(readHref('/read/my-ebook/one', () => place('/read/my-ebook/one-more/3'))).toBe('/read/my-ebook/one')
  })

  it('looks nothing up for an address that isn’t the reader’s', () => {
    expect(readHref('/library/x', () => place('/library/x/2'))).toBe('/library/x')
  })
})
