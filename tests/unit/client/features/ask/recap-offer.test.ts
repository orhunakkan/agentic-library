import { describe, expect, it } from 'vitest'
import {
  clearPrivateRecapDismissals,
  dismissedRecap,
  dismissRecap,
  lastReadAt,
  RECAP_AFTER_DAYS,
  readEnough,
  recapDue,
  recapOffersOn,
  recapOfferText,
  setRecapOffers,
} from '~/client/features/ask/recap-offer'
import { privateBookSlug } from '~/shared/content/book-slug'
import { buildReaderView, type ReaderView } from '~/shared/content/reader-view'
import { chapterFixture, metaFor, pagedFixture } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 7, 12)

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(entries))
  return {
    get length() {
      return map.size
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  }
}

/** The paged fixture as one long chapter, so only the page number can say how far the reader is. */
const unchaptered = {
  ...pagedFixture,
  chapters: [{ id: 'ch_1', title: 'Confessions', startPage: 7, endPage: 11, children: [] }],
}

const view = (slug: 'essays' | 'confessions', part: string, n?: string): ReaderView => {
  const content = slug === 'essays' ? chapterFixture : unchaptered
  const built = buildReaderView({ meta: metaFor(slug), catalog: fixtureCatalog }, content, part, n)
  if (!built) throw new Error(`${slug} ${part} ${n}`)
  return built
}

const due = (overrides: Partial<Parameters<typeof recapDue>[0]> = {}) =>
  recapDue({ lastRead: NOW - 8 * DAY, now: NOW, readEnough: true, enabled: true, dismissedFor: null, ...overrides })

describe('lastReadAt', () => {
  const openedAt = NOW - 1000

  it('takes this device’s last read when the account has nothing newer', () => {
    expect(lastReadAt({ localBefore: NOW - 9 * DAY, accountAt: NOW - 20 * DAY, openedAt })).toBe(NOW - 9 * DAY)
  })

  it('takes the account’s newer place from another device, which shortens the gap', () => {
    expect(lastReadAt({ localBefore: NOW - 9 * DAY, accountAt: NOW - 2 * DAY, openedAt })).toBe(NOW - 2 * DAY)
    expect(lastReadAt({ localBefore: 0, accountAt: NOW - 10 * DAY, openedAt })).toBe(NOW - 10 * DAY)
  })

  it('ignores the account’s place when it is this visit’s own', () => {
    expect(lastReadAt({ localBefore: NOW - 9 * DAY, accountAt: openedAt, openedAt })).toBe(NOW - 9 * DAY)
    expect(lastReadAt({ localBefore: NOW - 9 * DAY, accountAt: NOW, openedAt })).toBe(NOW - 9 * DAY)
  })

  it('is null when nothing says the book was read before', () => {
    expect(lastReadAt({ localBefore: 0, accountAt: null, openedAt })).toBeNull()
    expect(lastReadAt({ localBefore: 0, accountAt: openedAt + 5, openedAt })).toBeNull()
  })
})

describe('recapDue', () => {
  it('offers nothing after six days and offers a recap after seven', () => {
    expect(RECAP_AFTER_DAYS).toBe(7)
    expect(due({ lastRead: NOW - 6 * DAY })).toBe(false)
    expect(due({ lastRead: NOW - 7 * DAY + 1 })).toBe(false)
    expect(due({ lastRead: NOW - 7 * DAY })).toBe(true)
    expect(due({ lastRead: NOW - 40 * DAY })).toBe(true)
  })

  it('offers nothing when the book wasn’t read before', () => {
    expect(due({ lastRead: null })).toBe(false)
  })

  it('offers nothing to a reader who has read too little to recap', () => {
    expect(due({ readEnough: false })).toBe(false)
  })

  it('offers nothing when the offers are turned off', () => {
    expect(due({ enabled: false })).toBe(false)
  })

  it('offers nothing for the break it was dismissed for, and offers again after the next', () => {
    expect(due({ dismissedFor: NOW - 8 * DAY })).toBe(false)
    expect(due({ dismissedFor: NOW - 30 * DAY })).toBe(true)
  })
})

describe('readEnough', () => {
  it('is true past a chapter book’s first chapter, and false on its first page', () => {
    expect(readEnough(view('essays', 'self-reliance'))).toBe(true)
    expect(readEnough(view('essays', 'history', '3'))).toBe(false)
  })

  it('is true from the tenth page of a paged book in one long chapter, and false before it', () => {
    expect(view('confessions', '10').chapterIndex).toBe(0)
    expect(readEnough(view('confessions', '10'))).toBe(true)
    expect(readEnough(view('confessions', '9'))).toBe(false)
  })
})

/** The offer's question in English, `lastRead` before `now`. */
const offered = (lastRead: number, now: number) => testI18n('en')._(recapOfferText(lastRead, now))

describe('recapOfferText', () => {
  it('is translated for every length of break', () => {
    const pseudo = testI18n('en-XA')
    const texts = [8, 20, 40].map((days) => pseudo._(recapOfferText(NOW - days * DAY, NOW)))
    expect(untranslatedWords(texts)).toEqual([])
  })

  it('says a week ago from seven to thirteen days', () => {
    expect(offered(NOW - 7 * DAY, NOW)).toBe('You last read this a week ago. Want a recap of the story so far?')
    expect(offered(NOW - 13 * DAY - 1000, NOW)).toBe('You last read this a week ago. Want a recap of the story so far?')
  })

  it('counts the days from two weeks to a month', () => {
    expect(offered(NOW - 14 * DAY, NOW)).toBe('You last read this 14 days ago. Want a recap of the story so far?')
    expect(offered(NOW - 31 * DAY - 1000, NOW)).toBe(
      'You last read this 31 days ago. Want a recap of the story so far?',
    )
  })

  it('says over a month ago past 31 days', () => {
    expect(offered(NOW - 32 * DAY, NOW)).toBe('You last read this over a month ago. Want a recap of the story so far?')
  })
})

describe('the offer’s storage', () => {
  it('has offers on by default, and turns them off and on again', () => {
    const storage = memoryStorage()
    expect(recapOffersOn(storage)).toBe(true)
    setRecapOffers(storage, false)
    expect(storage.getItem('recap-offers')).toBe('off')
    expect(recapOffersOn(storage)).toBe(false)
    setRecapOffers(storage, true)
    expect(recapOffersOn(storage)).toBe(true)
    expect(recapOffersOn(null)).toBe(true)
  })

  it('keeps the break a book’s offer was dismissed for', () => {
    const storage = memoryStorage({ 'recap-dismissed:emma': 'nonsense' })
    expect(dismissedRecap(storage, 'emma')).toBeNull()
    expect(dismissedRecap(storage, 'persuasion')).toBeNull()
    dismissRecap(storage, 'emma', NOW - 8 * DAY)
    expect(storage.getItem('recap-dismissed:emma')).toBe(String(NOW - 8 * DAY))
    expect(dismissedRecap(storage, 'emma')).toBe(NOW - 8 * DAY)
    expect(dismissedRecap(null, 'emma')).toBeNull()
  })

  it('forgets the private books’ dismissals and keeps the catalogue’s and the switch', () => {
    const own = privateBookSlug('12341234-0000-4000-8000-000000000000')
    const storage = memoryStorage({
      [`recap-dismissed:${own}`]: '1',
      'recap-dismissed:emma': '2',
      'recap-offers': 'off',
    })
    clearPrivateRecapDismissals(storage)
    expect([...Array(storage.length)].map((_, i) => storage.key(i)).sort()).toEqual([
      'recap-dismissed:emma',
      'recap-offers',
    ])
  })
})
