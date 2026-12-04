import { describe, expect, it } from 'vitest'
import { finishEpisode, writeEpisode } from '~/client/features/player/position-store'
import { episodeForChapter } from '~/client/features/reader/listen'
import type { PlayerEpisode } from '~/shared/content/book-page'
import type { AudiobookPlayer } from '~/shared/content/private-book'

function memoryStorage(): Storage {
  const map = new Map<string, string>()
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

const BOOK = 'my-audiobook'
const episode = (id: string, pageHref: string | null): PlayerEpisode => ({
  id,
  title: `Part ${id}`,
  number: Number(id),
  durationMs: 600_000,
  audioUrl: '/a.m4b',
  startMs: 0,
  pageHref,
})

/** Credits with no text, two episodes for chapter one, and one for chapter two. */
const audio: AudiobookPlayer = {
  book: {
    slug: BOOK,
    title: 'Heard',
    author: 'Ada',
    href: '/h',
    coverUrl: '/c',
    cover: { background: ['#000', '#fff'], ink: '#fff', motif: 'arch' },
    image: null,
  },
  episodes: [
    episode('1', null),
    episode('2', '/read/my-ebook/one'),
    episode('3', '/read/my-ebook/one'),
    episode('4', '/read/my-ebook/two'),
  ],
}

describe('episodeForChapter', () => {
  it('plays the chapter’s first episode from the start when nothing was listened to', () => {
    expect(episodeForChapter(audio, '/read/my-ebook/one', memoryStorage())).toEqual({ episodeId: '2', from: 'start' })
    expect(episodeForChapter(audio, '/read/my-ebook/two', memoryStorage())).toEqual({ episodeId: '4', from: 'start' })
  })

  it('has nothing for a chapter no episode is read in', () => {
    expect(episodeForChapter(audio, '/read/my-ebook/three', memoryStorage())).toBeNull()
  })

  it('resumes where the listener last was, when that is inside one of the chapter’s episodes', () => {
    const storage = memoryStorage()
    writeEpisode(storage, BOOK, '2', 30_000, 1)
    writeEpisode(storage, BOOK, '3', 90_000, 2)
    expect(episodeForChapter(audio, '/read/my-ebook/one', storage)).toEqual({ episodeId: '3', from: 'saved' })
  })

  it('starts the chapter afresh when the listener last was in another chapter', () => {
    const storage = memoryStorage()
    writeEpisode(storage, BOOK, '3', 90_000, 1)
    writeEpisode(storage, BOOK, '4', 10_000, 2)
    expect(episodeForChapter(audio, '/read/my-ebook/one', storage)).toEqual({ episodeId: '2', from: 'start' })
  })

  it('starts the chapter afresh when the listener finished the episode they were last in', () => {
    const storage = memoryStorage()
    finishEpisode(storage, BOOK, '3', 1)
    expect(episodeForChapter(audio, '/read/my-ebook/one', storage)).toEqual({ episodeId: '2', from: 'start' })
  })

  it('ignores positions in another audiobook', () => {
    const storage = memoryStorage()
    writeEpisode(storage, 'another-book', '3', 90_000, 5)
    expect(episodeForChapter(audio, '/read/my-ebook/one', storage)).toEqual({ episodeId: '2', from: 'start' })
  })
})
