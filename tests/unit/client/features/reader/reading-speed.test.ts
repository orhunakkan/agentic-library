import { describe, expect, it } from 'vitest'
import {
  addSample,
  createPageTimer,
  MAX_SAMPLES,
  MIN_SAMPLES,
  nextPageHref,
  parseSpeed,
  type SpeedSample,
  wordsPerMinute,
} from '~/client/features/reader/reading-speed'
import { WORDS_PER_MINUTE } from '~/shared/articles/read-time'

/** A page of 300 words read in a minute, 300 words a minute. */
const steady: SpeedSample = { words: 300, seconds: 60 }

describe('parseSpeed', () => {
  it('reads a stored list of samples', () => {
    expect(parseSpeed(JSON.stringify([steady, { words: 200, seconds: 30 }]))).toEqual([
      steady,
      { words: 200, seconds: 30 },
    ])
  })

  it('gives an empty list for nothing stored, broken JSON or anything but a list', () => {
    for (const raw of [null, '', '{', '"text"', '{"words":300,"seconds":60}', '42', 'null']) {
      expect(parseSpeed(raw)).toEqual([])
    }
  })

  it('drops each item that is not a pair of positive numbers', () => {
    const raw = JSON.stringify([
      steady,
      null,
      { words: '300', seconds: 60 },
      { words: 300 },
      { words: 300, seconds: -1 },
      { words: 300, seconds: 0 },
      [300, 60],
    ])
    expect(parseSpeed(raw)).toEqual([steady])
  })
})

describe('addSample', () => {
  it('keeps a page read at a speed between 80 and 1,000 words a minute', () => {
    expect(addSample([], steady)).toEqual([steady])
    expect(addSample([], { words: 100, seconds: 75 })).toEqual([{ words: 100, seconds: 75 }])
    expect(addSample([], { words: 1000, seconds: 60 })).toEqual([{ words: 1000, seconds: 60 }])
  })

  it('leaves out a page under 100 words, a skim, a break and a page shown for no time', () => {
    const samples = [steady]
    for (const sample of [
      { words: 99, seconds: 30 },
      { words: 300, seconds: 17 },
      { words: 300, seconds: 226 },
      { words: 300, seconds: 0 },
    ]) {
      expect(addSample(samples, sample)).toBe(samples)
    }
  })

  it('keeps the newest 50', () => {
    const old = Array.from({ length: MAX_SAMPLES }, (_, i) => ({ words: 100 + i, seconds: 60 }))
    const added = addSample(old, steady)
    expect(added).toHaveLength(MAX_SAMPLES)
    expect(added[0]).toEqual({ words: 101, seconds: 60 })
    expect(added.at(-1)).toEqual(steady)
  })
})

describe('wordsPerMinute', () => {
  it('uses the articles’ 230 words a minute below 5 samples', () => {
    expect(wordsPerMinute([])).toBe(WORDS_PER_MINUTE)
    expect(wordsPerMinute(Array(MIN_SAMPLES - 1).fill(steady))).toBe(WORDS_PER_MINUTE)
  })

  it('gives all the words over all the minutes from 5 samples', () => {
    expect(wordsPerMinute(Array(MIN_SAMPLES).fill(steady))).toBe(300)
    expect(wordsPerMinute([...Array(4).fill(steady), { words: 600, seconds: 300 }])).toBe(1800 / 9)
  })
})

describe('nextPageHref', () => {
  it('gives the next page or the next chapter’s first page, and nothing at the end', () => {
    expect(nextPageHref({ kind: 'page', href: '/read/a/one/2' })).toBe('/read/a/one/2')
    expect(nextPageHref({ kind: 'chapter', href: '/read/a/two', title: 'Two' })).toBe('/read/a/two')
    expect(nextPageHref({ kind: 'end' })).toBeNull()
    expect(nextPageHref({ kind: 'start' })).toBeNull()
  })
})

describe('createPageTimer', () => {
  const page1 = { href: '/read/a/one', words: 300, nextHref: '/read/a/one/2' }
  const page2 = { href: '/read/a/one/2', words: 250, nextHref: '/read/a/two' }
  const page3 = { href: '/read/a/two', words: 400, nextHref: null }

  function timer() {
    let at = 1_000
    const pages = createPageTimer({ now: () => at })
    return { pages, wait: (seconds: number) => (at += seconds * 1000) }
  }

  it('gives nothing for the first page shown', () => {
    const { pages } = timer()
    expect(pages.show(page1)).toBeNull()
  })

  it('gives the page before, with the seconds it was shown, on a forward turn', () => {
    const { pages, wait } = timer()
    pages.show(page1)
    wait(70)
    expect(pages.show(page2)).toEqual({ words: 300, seconds: 70 })
  })

  it('gives a sample from a chapter’s last page to the next chapter’s first', () => {
    const { pages, wait } = timer()
    pages.show(page2)
    wait(50)
    expect(pages.show(page3)).toEqual({ words: 250, seconds: 50 })
  })

  it('gives nothing for a turn back or a jump through the contents', () => {
    const { pages, wait } = timer()
    pages.show(page2)
    wait(60)
    expect(pages.show(page1)).toBeNull()
    wait(60)
    expect(pages.show(page3)).toBeNull()
  })

  it('times a page from when it was shown, not from the page before', () => {
    const { pages, wait } = timer()
    pages.show(page1)
    wait(500)
    pages.show(page2)
    wait(40)
    expect(pages.show(page3)).toEqual({ words: 250, seconds: 40 })
  })

  it('keeps timing a page shown again, as a re-render does', () => {
    const { pages, wait } = timer()
    pages.show(page1)
    wait(30)
    expect(pages.show(page1)).toBeNull()
    wait(30)
    expect(pages.show(page2)).toEqual({ words: 300, seconds: 60 })
  })

  it('leaves out the time the page was hidden', () => {
    const { pages, wait } = timer()
    pages.show(page1)
    wait(20)
    pages.setVisible(false)
    wait(600)
    pages.setVisible(true)
    wait(40)
    expect(pages.show(page2)).toEqual({ words: 300, seconds: 60 })
  })

  it('counts nothing for a page during which something played or moved the page, even for a moment', () => {
    const { pages, wait } = timer()
    pages.show(page1)
    wait(10)
    pages.setPaused(true)
    pages.setPaused(true)
    wait(300)
    pages.setPaused(false)
    wait(50)
    expect(pages.show(page2)).toBeNull()
    pages.setPaused(true)
    wait(90)
    expect(pages.show(page3)).toBeNull()
  })

  it('counts the next page again once nothing plays', () => {
    const { pages, wait } = timer()
    pages.show(page1)
    pages.setPaused(true)
    wait(30)
    pages.setPaused(false)
    pages.show(page2)
    wait(60)
    expect(pages.show(page3)).toEqual({ words: 250, seconds: 60 })
  })

  it('starts a page shown while hidden only once the page is visible', () => {
    const { pages, wait } = timer()
    pages.setVisible(false)
    pages.show(page1)
    wait(100)
    pages.setVisible(true)
    wait(45)
    expect(pages.show(page2)).toEqual({ words: 300, seconds: 45 })
  })
})
