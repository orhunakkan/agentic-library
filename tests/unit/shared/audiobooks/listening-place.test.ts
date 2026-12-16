import { describe, expect, it } from 'vitest'
import { autoMap, sureMatches } from '~/shared/audiobooks/chapter-map'
import { estimatePlace, listenHref, parseListenHref, placeClock, readLater } from '~/shared/audiobooks/listening-place'

const MINUTE = 60_000

describe('estimatePlace', () => {
  it('gives nine tenths of the share heard, when each audio chapter is one text chapter', () => {
    const audio = [10 * MINUTE, 20 * MINUTE]
    const textChars = [1000, 4000]
    expect(estimatePlace(audio, [0, 1], textChars, { episode: 1, ms: 5 * MINUTE })).toEqual({ chapter: 0, chars: 450 })
    expect(estimatePlace(audio, [0, 1], textChars, { episode: 2, ms: 0 })).toEqual({ chapter: 1, chars: 0 })
    expect(estimatePlace(audio, [0, 1], textChars, { episode: 2, ms: 10 * MINUTE })).toEqual({
      chapter: 1,
      chars: 1800,
    })
  })

  it('counts two audio chapters in one text chapter as one reading of it, wherever they are', () => {
    const audio = [10 * MINUTE, 30 * MINUTE]
    expect(estimatePlace(audio, [0, 0], [1000], { episode: 1, ms: 10 * MINUTE })).toEqual({ chapter: 0, chars: 225 })
    expect(estimatePlace(audio, [0, 0], [1000], { episode: 2, ms: 10 * MINUTE })).toEqual({ chapter: 0, chars: 450 })
    const apart = [10 * MINUTE, 10 * MINUTE, 30 * MINUTE]
    expect(estimatePlace(apart, [0, 1, 0], [1000, 500], { episode: 1, ms: 10 * MINUTE })).toEqual({
      chapter: 0,
      chars: 225,
    })
  })

  it('spreads an audio chapter over the text chapters no other reads, and never past its share of them', () => {
    const audio = [10 * MINUTE, 10 * MINUTE]
    /** The second audio chapter is matched to the last of the three text chapters after the first one's. */
    const map = [0, 3]
    const textChars = [500, 1000, 1000, 1000]
    expect(estimatePlace(audio, map, textChars, { episode: 2, ms: 0 })).toEqual({ chapter: 1, chars: 0 })
    expect(estimatePlace(audio, map, textChars, { episode: 2, ms: 5 * MINUTE })).toEqual({ chapter: 2, chars: 350 })
    for (let ms = 0; ms <= 10 * MINUTE; ms += 30_000) {
      const place = estimatePlace(audio, map, textChars, { episode: 2, ms })
      const given = textChars.slice(1, place?.chapter).reduce((n, chars) => n + chars, 0) + (place?.chars ?? 0)
      expect(given, `${ms} ms`).toBeLessThanOrEqual((3000 * ms) / (10 * MINUTE))
    }
  })

  it('counts an unmatched audio chapter as more of the one before it, which it may be', () => {
    const audio = [10 * MINUTE, 10 * MINUTE, 10 * MINUTE]
    const at = (episode: number, ms: number) => estimatePlace(audio, [0, null, 1], [1000, 1000], { episode, ms })
    expect(at(1, 10 * MINUTE)).toEqual({ chapter: 0, chars: 450 })
    expect(at(2, 10 * MINUTE)).toEqual({ chapter: 0, chars: 450 })
    expect(at(3, 0)).toEqual({ chapter: 1, chars: 0 })
  })

  it('is null before the first match, as in opening credits', () => {
    expect(estimatePlace([MINUTE, MINUTE], [null, 0], [1000], { episode: 1, ms: 30_000 })).toBeNull()
    expect(estimatePlace([MINUTE], [null], [1000], { episode: 1, ms: 30_000 })).toBeNull()
  })

  it('counts none of an ebook chapter that only a later audio chapter reads', () => {
    const audio = [10 * MINUTE, 10 * MINUTE, 10 * MINUTE]
    const textChars = [500, 1000, 2000]
    expect(estimatePlace(audio, [0, 2, 1], textChars, { episode: 2, ms: 5 * MINUTE })).toEqual({
      chapter: 2,
      chars: 450,
    })
    expect(estimatePlace(audio, [0, 2, 1], textChars, { episode: 3, ms: 5 * MINUTE })).toEqual({
      chapter: 1,
      chars: 450,
    })
  })

  it('counts no time before a chapter starts or after it ends, and none in one with no length', () => {
    const audio = [10 * MINUTE]
    expect(estimatePlace(audio, [0], [1000], { episode: 1, ms: 99 * MINUTE })).toEqual({ chapter: 0, chars: 900 })
    expect(estimatePlace(audio, [0], [1000], { episode: 1, ms: -5 })).toEqual({ chapter: 0, chars: 0 })
    expect(estimatePlace([0], [0], [1000], { episode: 1, ms: 0 })).toEqual({ chapter: 0, chars: 0 })
  })

  it('is null for an audio chapter the book doesn’t have', () => {
    expect(estimatePlace([MINUTE], [0], [1000], { episode: 2, ms: 0 })).toBeNull()
    expect(estimatePlace([MINUTE], [0], [1000], { episode: 0, ms: 0 })).toBeNull()
  })

  it('shares the text out by time where matches are only guesses, up to the next that is sure', () => {
    const audio = [60, 60, 60, 60].map((minutes) => minutes * MINUTE)
    const textChars = [1000, 1000, 1000, 1000]
    const map = [0, 1, 1, 3]
    const sure = [false, false, false, true]
    expect(estimatePlace(audio, map, textChars, { episode: 2, ms: 0 }, sure)).toEqual({ chapter: 0, chars: 600 })
    expect(estimatePlace(audio, map, textChars, { episode: 4, ms: 0 }, sure)).toEqual({ chapter: 2, chars: 0 })
  })

  it('counts a chapter the next audio chapter reads too as still being read', () => {
    const audio = [1, 2, 3, 4].map(() => 10 * MINUTE)
    const textChars = [10_000, 10_000, 10_000, 10_000]
    /** Guessed one to one, with the second then matched to the first chapter by the reader. */
    const sure = [false, true, false, false]
    const place = estimatePlace(audio, [0, 0, 2, 3], textChars, { episode: 1, ms: 10 * MINUTE }, sure)
    expect(place).toMatchObject({ chapter: 0 })
    expect(place?.chars).toBeLessThanOrEqual(9000)
    const own = estimatePlace(audio, [0, 0, 2, 3], textChars, { episode: 1, ms: 10 * MINUTE })
    expect(own).toEqual({ chapter: 0, chars: 4500 })
  })

  it('passes over no chapter on the word of a guess', () => {
    const audio = [10 * MINUTE, 10 * MINUTE]
    /** The first was guessed to be halfway through the last chapter, and the reader says the second begins before it. */
    const place = estimatePlace(audio, [2, 1], [1000, 1000, 1000], { episode: 1, ms: 10 * MINUTE }, [false, true])
    expect(place).toEqual({ chapter: 1, chars: 350 })
  })

  it('never passes the listener in a book read evenly, however its chapters were guessed', () => {
    /** A fixed sequence, so a failure is the same each run. */
    let seed = 7
    const random = (low: number, high: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return low + (seed % (high - low + 1))
    }
    for (let book = 0; book < 300; book++) {
      const pageCounts = Array.from({ length: random(2, 25) }, () => random(1, 60))
      const textChars = pageCounts.map((pages) => pages * 1000)
      const total = textChars.reduce((n, chars) => n + chars, 0)
      const hours = random(2, 15)
      const parts = random(0, 1) === 0
      const lengths = Array.from({ length: hours }, (_, i) =>
        i === hours - 1 ? random(5, 60) * MINUTE : parts ? 60 * MINUTE : random(5, 90) * MINUTE,
      )
      const audio = lengths.map((durationMs, i) => ({ title: parts ? `Part ${i + 1}` : `Disc side ${i}x`, durationMs }))
      const text = pageCounts.map((pageCount, i) => ({ title: `Of the ${i}th matter`, pageCount }))
      const map = autoMap(audio, text)
      const time = lengths.reduce((n, ms) => n + ms, 0)
      for (const [i, length] of lengths.entries())
        for (const ms of [0, length / 3, length]) {
          const place = estimatePlace(lengths, map, textChars, { episode: i + 1, ms }, sureMatches(audio, text, map))
          if (!place) continue
          const given = textChars.slice(0, place.chapter).reduce((n, chars) => n + chars, 0) + place.chars
          const heard = (total * (lengths.slice(0, i).reduce((n, l) => n + l, 0) + ms)) / time
          expect(given, `book ${book}, part ${i + 1} at ${ms}`).toBeLessThanOrEqual(heard)
        }
    }
  })
})

describe('readLater', () => {
  it('names the ebook chapters that only later audio chapters read', () => {
    expect(readLater([1, 0], 1)).toEqual(new Set([0]))
    expect(readLater([1, 0], 2)).toEqual(new Set())
    /** Read in two places: how much of it was in the first isn't known, so it waits for the second. */
    expect(readLater([0, 1, 0], 2)).toEqual(new Set([0]))
    expect(readLater([0, 0, 1], 1)).toEqual(new Set())
    expect(readLater([0, 2, 1, 2, null], 2)).toEqual(new Set([1]))
  })
})

describe('placeClock', () => {
  it('says minutes and seconds, with the hours only when there are some', () => {
    expect(placeClock(0)).toBe('0:00')
    expect(placeClock(240_999)).toBe('4:00')
    expect(placeClock(754_000)).toBe('12:34')
    expect(placeClock(3_845_000)).toBe('1:04:05')
  })
})

describe('a link to a place in an audiobook', () => {
  const ID = '3f2b8c1e-5f0a-4b6e-9c7d-1a2b3c4d5e6f'

  it('reads back as the place it was made for, to the second', () => {
    const href = listenHref(ID, { episode: 3, ms: 240_900 })
    expect(href).toBe(`/account/books/${ID}?listen=3&at=240`)
    expect(parseListenHref(href)).toEqual({ bookId: ID, at: { episode: 3, ms: 240_000 } })
  })

  it.each([
    '/account/books/not-an-id?listen=3&at=240',
    `/account/books/${ID}`,
    `/account/books/${ID}?listen=0&at=240`,
    `/account/books/${ID}?listen=3&at=-1`,
    `/account/books/${ID}?listen=3&at=240&next=//evil.example`,
    `https://evil.example/account/books/${ID}?listen=3&at=240`,
  ])('is null for %s', (href) => {
    expect(parseListenHref(href)).toBeNull()
  })
})
