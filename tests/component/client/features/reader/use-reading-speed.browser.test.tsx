import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { SPEED_KEY } from '~/client/features/reader/reading-speed'
import { useReadingSpeed } from '~/client/features/reader/use-reading-speed'
import { WORDS_PER_MINUTE } from '~/shared/articles/read-time'
import type { ReaderView } from '~/shared/content/reader-view'
import type { ChapterBook } from '~/shared/content/schema'
import { mountHook } from '../../../../support/client/mount'
import { readerViewAt } from '../../../../support/client/reader-view'

const { addWords } = vi.hoisted(() => ({ addWords: vi.fn() }))
vi.mock('~/client/features/reading-stats/reading-time', () => ({ readingTime: { addWords } }))

/** A page of 300 words, so a turn a minute is 300 words a minute. */
const page = `<p>${Array(300).fill('word').join(' ')}</p>`

/** Essays with two chapters of four pages each, every page 300 words. */
const book: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    { id: 'ch_1', slug: 'one', title: 'One', pages: Array(4).fill(page) },
    { id: 'ch_2', slug: 'two', title: 'Two', pages: Array(4).fill(page) },
  ],
}

const hrefs = book.chapters.flatMap((chapter) =>
  chapter.pages.map((_, i) => (i === 0 ? `/read/essays/${chapter.slug}` : `/read/essays/${chapter.slug}/${i + 1}`)),
)
const viewAt = (i: number) => readerViewAt(book, hrefs[i] ?? '')

const stored = (): unknown => JSON.parse(localStorage.getItem(SPEED_KEY) ?? 'null')

/**
 * Fakes only the clock the timer reads, so the browser's own timers and Vitest's waiting run as usual. `expect.poll`
 * moves a fake clock on as it waits, so a test polls only once its pages are turned.
 */
function fakeClock() {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

type Props = { view: ReaderView; playing: boolean }
const useSpeed = ({ view, playing }: Props) => useReadingSpeed(view, playing)

beforeEach(() => {
  addWords.mockClear()
  localStorage.removeItem(SPEED_KEY)
  return () => localStorage.removeItem(SPEED_KEY)
})

describe('useReadingSpeed', () => {
  it('learns from forward turns, storing each page read and answering with the reader’s own pace', async () => {
    fakeClock()
    const hook = mountHook(useSpeed, { view: viewAt(0), playing: false })
    for (let i = 1; i <= 5; i++) {
      vi.advanceTimersByTime(60_000)
      hook.rerender({ view: viewAt(i), playing: false })
    }

    expect(stored()).toEqual(Array(5).fill({ words: 300, seconds: 60 }))
    await expect.poll(() => hook.current).toBe(300)
  })

  it('hands each page read through to the account’s reading time, and none that doesn’t count', () => {
    fakeClock()
    const hook = mountHook(useSpeed, { view: viewAt(0), playing: false })
    vi.advanceTimersByTime(60_000)
    hook.rerender({ view: viewAt(1), playing: false })
    expect(addWords).toHaveBeenCalledExactlyOnceWith('essays', 300, 60)
    vi.advanceTimersByTime(1_000)
    hook.rerender({ view: viewAt(2), playing: false })
    vi.advanceTimersByTime(60_000)
    hook.rerender({ view: viewAt(1), playing: false })
    expect(addWords).toHaveBeenCalledTimes(1)
  })

  it('starts from the speed stored on this device', async () => {
    localStorage.setItem(SPEED_KEY, JSON.stringify(Array(5).fill({ words: 400, seconds: 60 })))
    const hook = mountHook(useSpeed, { view: viewAt(0), playing: false })
    await expect.poll(() => hook.current).toBe(400)
  })

  it('learns nothing while read aloud or an audiobook plays', async () => {
    fakeClock()
    const hook = mountHook(useSpeed, { view: viewAt(0), playing: true })
    for (let i = 1; i <= 6; i++) {
      vi.advanceTimersByTime(60_000)
      hook.rerender({ view: viewAt(i), playing: true })
    }
    expect(stored()).toBeNull()
    await expect.poll(() => hook.current).toBe(WORDS_PER_MINUTE)
  })

  it('leaves out the time the tab was hidden', () => {
    fakeClock()
    const hook = mountHook(useSpeed, { view: viewAt(0), playing: false })
    vi.advanceTimersByTime(30_000)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(600_000)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(30_000)
    hook.rerender({ view: viewAt(1), playing: false })
    expect(stored()).toEqual([{ words: 300, seconds: 60 }])
  })
})
