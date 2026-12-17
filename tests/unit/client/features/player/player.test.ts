import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPlayer, type PlayerDeps, type ReadAloudFactory, UP_NEXT_DELAY_MS } from '~/client/features/player/player'
import type { FetchResult } from '~/client/features/read-aloud/controller'
import { repoSpeechData, repoSpeechKey } from '~/client/features/read-aloud/repo-speech'
import type { Speaker, SpeakHandlers } from '~/client/features/read-aloud/speaker'
import type { VoiceLike } from '~/client/features/read-aloud/voices'
import type { PlayerBook, PlayerEpisode } from '~/shared/content/book-page'
import type { ChapterBook } from '~/shared/content/schema'
import { type SpeechChapterData, speechChapter } from '~/shared/read-aloud/speech-text'
import { fakeAudio } from '../../../../fixtures/fake-audio'

const essays: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    { id: 'c1', slug: 'history', title: 'History', pages: ['<p>One. Two.</p>'] },
    { id: 'c2', slug: 'self', title: 'Self', pages: ['<p>Three.</p>'] },
  ],
}
const essaysInfo = {
  slug: 'essays',
  title: 'Essays',
  author: 'Emerson',
  href: '/library/s/essays',
  coverUrl: '/covers/essays.svg',
  cover: { background: ['#000', '#111'], ink: '#fff', motif: 'arch' },
  language: 'en',
  chapterTitles: ['History', 'Self'],
} as SpeechChapterData['book']

const machine: PlayerBook = {
  slug: 'time-machine',
  title: 'The Time Machine',
  author: 'H. G. Wells',
  href: '/library/wells/time-machine',
  coverUrl: '/covers/time-machine.jpg',
  cover: {} as PlayerBook['cover'],
  image: null,
}
const episode = (id: string, number: number): PlayerEpisode => ({
  id,
  number,
  title: `Chapter ${number}`,
  durationMs: 600_000,
  audioUrl: `/audio/${id}.mp3`,
  startMs: 0,
  pageHref: null,
})
const episodes = [episode('e1', 1), episode('e2', 2)]

const english: VoiceLike = { name: 'Local', lang: 'en-US', voiceURI: 'Local', localService: true, default: false }
const history = { kind: 'page', chapter: 0, position: { chapter: 'history', page: 1 } } as const

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

function setup(
  options: {
    fetch?: (book: string, index: number) => Promise<FetchResult>
    signedIn?: boolean
    speaks?: boolean
    sourceOf?: (url: string) => string
    upNext?: PlayerDeps['upNext']
  } = {},
) {
  const audio = fakeAudio()
  const said: string[] = []
  let handlers: SpeakHandlers | null = null
  const speaker: Speaker = {
    speak: (text, _opts, h) => {
      said.push(text)
      handlers = h
    },
    stop: () => {
      handlers = null
    },
    prime: () => {},
    close: () => {},
  }
  const built: boolean[] = []
  const disposed = vi.fn()
  const readAloud: ReadAloudFactory = (signedIn) => {
    built.push(signedIn)
    if (options.speaks === false) return null
    return {
      controller: {
        speaker,
        loadVoices: async () => [english],
        fetchChapter:
          options.fetch ??
          (async (_book, index) => {
            const chapter = speechChapter(essays, index)
            return chapter ? { ok: true, data: { book: essaysInfo, chapter } } : { ok: false, reason: 'not-found' }
          }),
        locale: 'en-US',
      },
      aside: { speaker, loadVoices: async () => [english], downloaded: async () => [], locale: 'en-US' },
      dispose: disposed,
    }
  }
  const deps = {
    storage: null,
    queue: vi.fn(),
    signedIn: options.signedIn ?? false,
    onBookFinished: vi.fn(),
    onSleepEnded: vi.fn(),
    onNotice: vi.fn(),
    lockScreen: vi.fn(() => ({ update: vi.fn(), dispose: vi.fn() })),
    sourceOf: options.sourceOf,
    upNext: options.upNext,
    onUpNext: vi.fn(),
  }
  const player = createPlayer(deps)
  player.attach({ audiobook: audio, readAloud })
  return {
    player,
    audio,
    deps,
    built,
    disposed,
    said,
    /** Finishes the sentence read aloud is saying. */
    end: async () => {
      const h = handlers
      handlers = null
      h?.onEnd()
      await flush()
    },
    readAloud: async (at: Parameters<typeof player.readAloud.start>[1] = history) => {
      player.readAloud.start('essays', at)
      await flush()
    },
    playAudiobook: () => {
      player.audiobook.play(machine, episodes, 'e1')
      audio.fire('play')
    },
  }
}

afterEach(() => vi.useRealTimers())

describe('where an audiobook plays from', () => {
  it('asks `sourceOf` for each file, so a downloaded one plays from the device', () => {
    const t = setup({ sourceOf: (url) => `blob:${url}` })
    t.player.audiobook.play(machine, episodes, 'e1')
    expect(t.audio.src).toBe(`blob:${episodes[0]?.audioUrl}`)
  })
})

describe('one source plays at a time', () => {
  it('read aloud starting closes the audiobook and turns its sleep timer off', async () => {
    const t = setup()
    t.playAudiobook()
    t.player.setSleep(30)
    await t.readAloud()
    expect(t.player.state().audiobook.current).toBeNull()
    expect(t.player.state()).toMatchObject({ sleepChoice: 'off', now: { source: 'read-aloud' } })
    expect(t.said).toEqual(['Chapter 1. History.'])
  })

  it('an audiobook starting closes read aloud and turns its sleep timer off', async () => {
    const t = setup()
    await t.readAloud()
    t.player.setSleep(15)
    t.playAudiobook()
    expect(t.player.state().readAloud.book).toBeNull()
    expect(t.player.state()).toMatchObject({ sleepChoice: 'off', now: { source: 'audiobook', episode: { id: 'e1' } } })
  })

  it('an aside pauses read aloud and the audiobook', async () => {
    const t = setup()
    await t.readAloud()
    t.player.aside.say(
      ['Hello.'],
      { lang: 'en', privateBook: false },
      {
        onIdle: () => {},
        onFailed: () => {},
        onInterrupted: () => {},
      },
    )
    expect(t.player.state().readAloud.status).toBe('paused')
    t.playAudiobook()
    t.player.aside.hush()
    expect(t.audio.pause).toHaveBeenCalled()
  })

  it('an audiobook plays on after an aside, once, from its place', () => {
    const t = setup()
    t.playAudiobook()
    t.audio.currentTime = 42
    const carryOn = t.player.aside.hush()
    t.audio.fire('pause')
    const plays = t.audio.play.mock.calls.length
    expect(carryOn()).toBe(true)
    expect(t.audio.play).toHaveBeenCalledTimes(plays + 1)
    expect(t.audio.currentTime).toBe(42)
    t.audio.fire('play')
    expect(carryOn()).toBe(false)
  })

  it('read aloud plays on after an aside, from the sentence it was paused on', async () => {
    const t = setup()
    await t.readAloud()
    await t.end()
    const carryOn = t.player.aside.hush()
    expect(t.player.state().readAloud.status).toBe('paused')
    expect(carryOn()).toBe(true)
    expect(t.player.state().readAloud.status).toBe('playing')
    expect(t.said).toEqual(['Chapter 1. History.', 'One.', 'One.'])
  })

  it('nothing plays on after an aside when the book was paused, closed, or gave way to another', async () => {
    const t = setup()
    expect(t.player.aside.hush()()).toBe(false)
    await t.readAloud()
    t.player.readAloud.pause()
    expect(t.player.aside.hush()()).toBe(false)
    expect(t.player.state().readAloud.status).toBe('paused')
    t.player.readAloud.toggle()
    const afterClosing = t.player.aside.hush()
    t.player.readAloud.close()
    expect(afterClosing()).toBe(false)
    await t.readAloud()
    const afterAnother = t.player.aside.hush()
    t.playAudiobook()
    expect(afterAnother()).toBe(false)
    expect(t.player.state().now).toMatchObject({ source: 'audiobook' })
  })

  it('doesn’t say read aloud plays on while it loads the chapter the reader went to', async () => {
    const t = setup()
    await t.readAloud()
    const carryOn = t.player.aside.hush()
    t.player.readAloud.toChapter(1)
    expect(carryOn()).toBe(false)
  })

  it('says whether something plays, whichever source it is', async () => {
    const t = setup()
    await t.readAloud()
    expect(t.player.state().playing).toBe(true)
    t.player.readAloud.pause()
    expect(t.player.state().playing).toBe(false)
    t.playAudiobook()
    expect(t.player.state().playing).toBe(true)
  })
})

describe('the sleep timer', () => {
  it('stops read aloud at the end of the chapter, then turns itself off', async () => {
    const t = setup()
    t.player.setSleep('end-of-part')
    await t.readAloud()
    await t.end()
    await t.end()
    await t.end()
    expect(t.player.state()).toMatchObject({
      sleepChoice: 'off',
      readAloud: { status: 'paused', chapter: { index: 1 } },
    })
    expect(t.said).toEqual(['Chapter 1. History.', 'One.', 'Two.'])
    expect(t.deps.onSleepEnded).toHaveBeenCalledOnce()
  })

  it('turns the end-of-chapter timer off when read aloud closes itself (#96)', async () => {
    const t = setup({ fetch: async () => ({ ok: false, reason: 'failed' }) })
    t.player.setSleep('end-of-part')
    await t.readAloud()
    expect(t.player.state()).toMatchObject({ readAloud: { book: null, problem: { kind: 'load-failed' } } })
    expect(t.player.state()).toMatchObject({ sleep: { kind: 'off' }, sleepChoice: 'off' })
  })

  it('counts its minutes while read aloud plays, then stops after the sentence', async () => {
    vi.useFakeTimers()
    const t = setup()
    t.player.setSleep(15)
    await t.readAloud()
    vi.advanceTimersByTime(15 * 60_000)
    expect(t.player.state().sleep).toEqual({ kind: 'off' })
    expect(t.deps.onSleepEnded).not.toHaveBeenCalled()
    await t.end()
    expect(t.player.state().readAloud.status).toBe('paused')
    expect(t.said).toEqual(['Chapter 1. History.'])
    expect(t.deps.onSleepEnded).toHaveBeenCalledOnce()
  })
})

describe('signing in or out', () => {
  it('builds read aloud again for whoever is signed in, closing the book it was reading', async () => {
    const t = setup()
    await t.readAloud()
    t.player.setSignedIn(true)
    expect(t.built).toEqual([false, true])
    expect(t.disposed).toHaveBeenCalledOnce()
    expect(t.player.state().readAloud.book).toBeNull()
    t.player.setSignedIn(true)
    expect(t.built).toEqual([false, true])
  })

  it('leaves the audiobook and its sleep timer alone', () => {
    const t = setup()
    t.playAudiobook()
    t.player.setSleep(30)
    t.player.setSignedIn(true)
    expect(t.player.state()).toMatchObject({ sleepChoice: 30, now: { source: 'audiobook' } })
  })
})

describe('the state', () => {
  it('is one snapshot between changes, and subscribers hear each change', async () => {
    const t = setup()
    const heard = vi.fn()
    const stop = t.player.subscribe(heard)
    const before = t.player.state()
    expect(t.player.state()).toBe(before)
    t.playAudiobook()
    expect(heard).toHaveBeenCalled()
    expect(t.player.state()).not.toBe(before)
    stop()
    heard.mockClear()
    t.player.audiobook.close()
    expect(heard).not.toHaveBeenCalled()
  })

  it('says read aloud is supported only where the browser can speak', () => {
    expect(setup().player.state().readAloudSupported).toBe(true)
    expect(setup({ speaks: false }).player.state().readAloudSupported).toBe(false)
  })

  it('shows the lock screen what is playing', () => {
    const t = setup()
    t.playAudiobook()
    const screen = t.deps.lockScreen.mock.results[0]?.value
    expect(screen?.update).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'audiobook' }))
  })

  it('lets the media go once detached', () => {
    const t = setup()
    t.playAudiobook()
    t.player.detach()
    expect(t.player.state()).toMatchObject({ now: { source: null }, playing: false, readAloudSupported: false })
    t.player.audiobook.play(machine, episodes, 'e2')
    expect(t.audio.play).toHaveBeenCalledOnce()
  })
})

describe('moving within what plays', () => {
  it("goes to read aloud's chapter, following it", async () => {
    const t = setup()
    await t.readAloud()
    t.player.readAloud.setFollowing(false)
    t.player.toPart('1')
    await flush()
    expect(t.player.state().readAloud).toMatchObject({ following: true, chapter: { index: 1 } })
  })

  it("goes to the audiobook's episode", () => {
    const t = setup()
    t.playAudiobook()
    t.player.toPart('e2')
    expect(t.player.state().audiobook.current?.id).toBe('e2')
  })

  it('plays a bookmark in the source now playing', async () => {
    const t = setup()
    t.playAudiobook()
    t.player.playBookmark({
      kind: 'episode',
      note: null,
      id: 'b',
      status: 'ok',
      positionMs: 60_000,
      createdAt: '',
      episode: episodes[1] ?? null,
    })
    expect(t.player.state().audiobook).toMatchObject({ current: { id: 'e2' }, positionMs: 60_000 })

    await t.readAloud()
    const place = {
      chapterIndex: 1,
      chapterTitle: 'Self',
      chapter: 'self',
      page: 1,
      pageHref: '/read/essays/self/1',
      label: 'p. 1',
      position: 0,
      start: 0,
    }
    t.player.playBookmark({ kind: 'voice', id: 'v', status: 'ok', opening: 'Three', place, note: null, createdAt: '' })
    await flush()
    expect(t.player.state().readAloud).toMatchObject({ following: true, chapter: { index: 1 } })
    expect(t.said.at(-1)).toBe('Three.')
  })
})

describe('a repository file read aloud', () => {
  it('never reaches the sync outbox, as it pauses or ends, while a book does', async () => {
    const key = repoSpeechKey('7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f', 'README.md')
    const data = repoSpeechData(
      { id: '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f', owner: 'folio-test', name: 'sample' },
      'README.md',
      { text: 'One. Two.', blocks: [{ start: 0, end: 9, kind: 'text' }] },
      'en',
    )
    const t = setup({ fetch: async () => ({ ok: true, data }) })
    t.player.readAloud.start(key, { kind: 'page', chapter: 0, position: { chapter: 'file', page: 1 } })
    await flush()
    t.player.readAloud.pause()
    t.player.readAloud.toggle()
    await t.end()
    await t.end()
    expect(t.said).toEqual(['One.', 'One.', 'Two.'])
    expect(t.deps.queue).not.toHaveBeenCalled()
    expect(t.deps.onBookFinished).not.toHaveBeenCalled()

    const book = setup()
    await book.readAloud()
    book.player.readAloud.pause()
    expect(book.deps.queue).toHaveBeenCalledWith(expect.objectContaining({ book: 'essays', kind: 'voice' }))
  })
})

describe('up next, when read aloud ends a book', () => {
  const lastChapter = { kind: 'page', chapter: 1, position: { chapter: 'self', page: 1 } } as const
  const fetched: string[] = []
  const fetch = async (book: string, index: number): Promise<FetchResult> => {
    fetched.push(book)
    const chapter = speechChapter(essays, index)
    return chapter ? { ok: true, data: { book: essaysInfo, chapter } } : { ok: false, reason: 'not-found' }
  }

  /** Reads the last chapter to its end: its title, then its one sentence. */
  async function toTheEnd(t: ReturnType<typeof setup>) {
    await t.readAloud(lastChapter)
    await t.end()
    await t.end()
    expect(t.player.state().readAloud.status).toBe('ended')
  }

  it('starts the next book at its saved place after the pause, and says which', async () => {
    vi.useFakeTimers()
    fetched.length = 0
    const upNext = vi.fn(async () => ({ book: 'walden', title: 'Walden' }))
    const t = setup({ fetch, upNext })
    const start = vi.spyOn(t.player.readAloud, 'start')
    await toTheEnd(t)
    expect(t.deps.onBookFinished).toHaveBeenCalledWith({ slug: 'essays', title: 'Essays' })
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS - 1)
    await flush()
    expect(upNext).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    await flush()
    expect(upNext).toHaveBeenCalledWith('essays')
    expect(start).toHaveBeenLastCalledWith('walden', { kind: 'saved' })
    expect(t.deps.onUpNext).toHaveBeenCalledWith('Walden')
    expect(fetched.at(-1)).toBe('walden')
    expect(t.player.state().readAloud.status).toBe('playing')
  })

  it('stays ended when nothing is up next: autoplay off or an empty queue', async () => {
    vi.useFakeTimers()
    const upNext = vi.fn(async () => null)
    const t = setup({ upNext })
    await toTheEnd(t)
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    expect(upNext).toHaveBeenCalledOnce()
    expect(t.deps.onUpNext).not.toHaveBeenCalled()
    expect(t.player.state().readAloud.status).toBe('ended')
  })

  it('stops at the book’s end when the sleep timer is set to the end of the chapter, which ends the timer', async () => {
    vi.useFakeTimers()
    const upNext = vi.fn(async () => ({ book: 'walden', title: 'Walden' }))
    const t = setup({ upNext })
    t.player.setSleep('end-of-part')
    await toTheEnd(t)
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    expect(upNext).not.toHaveBeenCalled()
    expect(t.player.state()).toMatchObject({ sleepChoice: 'off', readAloud: { status: 'ended' } })
    expect(t.deps.onSleepEnded).toHaveBeenCalledOnce()
  })

  it('carries a minutes timer on into the next book', async () => {
    vi.useFakeTimers()
    const t = setup({ upNext: async () => ({ book: 'walden', title: 'Walden' }) })
    t.player.setSleep(30)
    await toTheEnd(t)
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    expect(t.deps.onUpNext).toHaveBeenCalledWith('Walden')
    expect(t.player.state().sleepChoice).toBe(30)
  })

  it('lets a book the reader starts during the pause win, and does nothing once they close the player', async () => {
    vi.useFakeTimers()
    const upNext = vi.fn(async () => ({ book: 'walden', title: 'Walden' }))
    const t = setup({ upNext })
    await toTheEnd(t)
    await t.readAloud()
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    expect(upNext).not.toHaveBeenCalled()

    const closed = setup({ upNext })
    await toTheEnd(closed)
    closed.player.readAloud.close()
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    expect(upNext).not.toHaveBeenCalled()
  })

  it('doesn’t play what comes up next when the reader started something while it was being fetched', async () => {
    vi.useFakeTimers()
    const next = Promise.withResolvers<{ book: string; title: string } | null>()
    const upNext = vi.fn(() => next.promise)
    const t = setup({ upNext })
    await toTheEnd(t)
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    t.player.readAloud.close()
    next.resolve({ book: 'walden', title: 'Walden' })
    await flush()
    expect(t.deps.onUpNext).not.toHaveBeenCalled()
    expect(t.player.state().readAloud.book).toBeNull()
  })

  it('plays what comes up next once when the reader ends the same book again within the pause', async () => {
    vi.useFakeTimers()
    const upNext = vi.fn(async () => ({ book: 'walden', title: 'Walden' }))
    const t = setup({ upNext })
    await toTheEnd(t)
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS / 2)
    await toTheEnd(t)
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    expect(upNext).toHaveBeenCalledOnce()
  })

  it('waits for nothing when the player has no queue', async () => {
    vi.useFakeTimers()
    const t = setup()
    await toTheEnd(t)
    vi.advanceTimersByTime(UP_NEXT_DELAY_MS)
    await flush()
    expect(t.player.state().readAloud.status).toBe('ended')
  })
})
