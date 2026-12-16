import { describe, expect, it } from 'vitest'
import { estimatePlace, listenHref, parseListenHref, placeClock } from '~/shared/audiobooks/listening-place'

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

  it('counts two audio chapters in one text chapter as one reading of it', () => {
    const audio = [10 * MINUTE, 30 * MINUTE]
    expect(estimatePlace(audio, [0, 0], [1000], { episode: 1, ms: 10 * MINUTE })).toEqual({ chapter: 0, chars: 225 })
    expect(estimatePlace(audio, [0, 0], [1000], { episode: 2, ms: 10 * MINUTE })).toEqual({ chapter: 0, chars: 450 })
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

  it('stays at the last matched chapter through credits, and is null before the first match', () => {
    const audio = [MINUTE, 10 * MINUTE, MINUTE]
    const map = [null, 0, null]
    expect(estimatePlace(audio, map, [1000], { episode: 1, ms: 30_000 })).toBeNull()
    expect(estimatePlace(audio, map, [1000], { episode: 3, ms: 30_000 })).toEqual({ chapter: 0, chars: 900 })
  })

  it('leaves out the later part of a chapter whose reading an unmatched audio chapter interrupts', () => {
    const audio = [10 * MINUTE, MINUTE, 10 * MINUTE]
    expect(estimatePlace(audio, [0, null, 0], [1000], { episode: 2, ms: 30_000 })).toEqual({ chapter: 0, chars: 450 })
  })

  it('starts at the matched chapter itself when one after it was matched before', () => {
    const audio = [10 * MINUTE, 10 * MINUTE]
    expect(estimatePlace(audio, [2, 1], [500, 1000, 500], { episode: 2, ms: 5 * MINUTE })).toEqual({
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
