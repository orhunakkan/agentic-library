import { describe, expect, it, vi } from 'vitest'
import { createAside } from '~/client/features/read-aloud/aside'
import { CLOUD_VOICE_PREFIX } from '~/client/features/read-aloud/cloud-speaker'
import {
  type ControllerDeps,
  createReadAloud,
  type FetchResult,
  MAX_FAILURES,
  SAVE_EVERY_MS,
  type StartAt,
} from '~/client/features/read-aloud/controller'
import {
  positionKey,
  readPosition,
  readReplacements,
  SPEED_KEY,
  VOICE_KEY,
  voiceChoiceKey,
  writePosition,
  writeReplacements,
} from '~/client/features/read-aloud/position-store'
import { repoSpeechData, repoSpeechKey } from '~/client/features/read-aloud/repo-speech'
import { reviewSpeechData } from '~/client/features/read-aloud/review-speech'
import type { Speaker, SpeakHandlers, SpeakOptions, SpeakProblem } from '~/client/features/read-aloud/speaker'
import type { VoiceLike } from '~/client/features/read-aloud/voices'
import { privateBookSlug } from '~/shared/content/book-slug'
import type { ChapterBook } from '~/shared/content/schema'
import type { KeyVoicesState, SpeechVoicesState } from '~/shared/read-aloud/cloud'
import { ENGINE_BYTES, FOLIO_VOICES } from '~/shared/read-aloud/folio-voices'
import { type SpeechChapterData, speechChapter } from '~/shared/read-aloud/speech-text'
import { memoryStorage } from '../../../../fixtures/cache-storage'
import { testI18n } from '../../../../support/client/i18n'
import { fakeVoiceStore } from '../../../../support/client/voice-store'

const book: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    { id: 'c1', slug: 'history', title: 'History', pages: ['<p>One. Two.</p>', '<p>Three.</p>'] },
    { id: 'c2', slug: 'self', title: 'Self', pages: ['<p>Four.</p><pre>let x = 1</pre>'] },
  ],
}
const bookInfo = {
  slug: 'essays',
  title: 'Essays',
  author: 'Emerson',
  href: '/library/s/essays',
  coverUrl: '/covers/essays.svg',
  cover: { background: ['#000', '#111'], ink: '#fff', motif: 'arch' },
  language: 'en',
  chapterTitles: ['History', 'Self'],
} as SpeechChapterData['book']

const voice = (name: string, extra: Partial<VoiceLike> = {}): VoiceLike => ({
  name,
  lang: 'en-US',
  voiceURI: name,
  localService: true,
  default: false,
  ...extra,
})
const local = voice('Local')
const online = voice('Online (Natural)', { localService: false })

/** Stands in for the arbiter; `endOfChapter()` sets a one-shot end-of-chapter sleep timer. */
function fakeArbiter() {
  let endOfPart = false
  return {
    beforeReadAloud: vi.fn(),
    playing: vi.fn(),
    closed: vi.fn(),
    readAloudSlept: vi.fn(),
    partEnded: vi.fn((): 'stop' | 'continue' => {
      if (!endOfPart) return 'continue'
      endOfPart = false
      return 'stop'
    }),
    endOfChapter: () => {
      endOfPart = true
    },
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function setup(
  options: {
    voices?: VoiceLike[]
    fetch?: (slug: string, chapter: number) => Promise<FetchResult>
    storage?: Storage
    content?: ChapterBook
    onSaved?: ControllerDeps['onSaved']
    cloud?: () => Promise<SpeechVoicesState>
    keys?: () => Promise<KeyVoicesState>
  } = {},
) {
  const said: { text: string; rate: number; voice: string | null; lang: string; engine: 'device' | 'cloud' }[] = []
  const cloudSaid: Pick<SpeakOptions, 'ref' | 'model' | 'ahead'>[] = []
  const aheads: SpeakOptions['ahead'][] = []
  let handlers: SpeakHandlers | null = null
  let stops = 0
  const primes = { count: 0 }
  const closes = { count: 0 }
  const speaker: Speaker = {
    speak: (text, opts, h) => {
      said.push({ text, rate: opts.rate, voice: opts.voice?.name ?? null, lang: opts.lang, engine: 'device' })
      aheads.push(opts.ahead)
      handlers = h
    },
    stop: () => {
      stops++
      handlers = null
    },
    prime: () => {},
    close: () => {},
  }
  const cloudSpeaker = (options.cloud || options.keys) && {
    speak: (text: string, opts: SpeakOptions, h: SpeakHandlers) => {
      said.push({ text, rate: opts.rate, voice: opts.voice?.name ?? null, lang: opts.lang, engine: 'cloud' })
      cloudSaid.push({ ref: opts.ref, model: opts.model, ahead: opts.ahead })
      aheads.push(opts.ahead)
      handlers = h
    },
    stop: () => {
      handlers = null
    },
    prime: () => void primes.count++,
    close: () => void closes.count++,
  }
  const cloudLoads: string[] = []
  const keyLoads: string[] = []
  const content = options.content ?? book
  const fetches: number[] = []
  const fetchChapter =
    options.fetch ??
    (async (slug: string, index: number): Promise<FetchResult> => {
      fetches.push(index)
      const chapter = slug === 'essays' ? speechChapter(content, index) : null
      return chapter ? { ok: true, data: { book: bookInfo, chapter } } : { ok: false, reason: 'not-found' }
    })
  const storage = options.storage ?? memoryStorage()
  let clock = 0
  const arbiter = fakeArbiter()
  const readAloud = createReadAloud({
    speaker,
    loadVoices: async () => options.voices ?? [local, online],
    fetchChapter,
    storage,
    onState: () => {},
    arbiter,
    locale: 'en-US',
    now: () => clock,
    onSaved: options.onSaved,
    cloudSpeaker,
    loadCloudVoices: options.cloud
      ? (book) => {
          cloudLoads.push(book)
          return (options.cloud as () => Promise<SpeechVoicesState>)()
        }
      : undefined,
    loadKeyVoices: options.keys
      ? (book) => {
          keyLoads.push(book)
          return (options.keys as () => Promise<KeyVoicesState>)()
        }
      : undefined,
  })
  return {
    readAloud,
    speaker,
    said,
    cloudSaid,
    aheads,
    cloudLoads,
    keyLoads,
    primes,
    closes,
    texts: () => said.map((s) => s.text),
    fetches,
    storage,
    arbiter,
    state: () => readAloud.state(),
    stops: () => stops,
    tick: (ms: number) => {
      clock += ms
    },
    end: async () => {
      const h = handlers
      handlers = null
      h?.onEnd()
      await flush()
    },
    fail: async (problem: SpeakProblem = { kind: 'failed' }) => {
      const h = handlers
      handlers = null
      h?.onError(problem)
      await flush()
    },
    start: async (at: StartAt, slug = 'essays') => {
      readAloud.start(slug, at)
      await flush()
    },
  }
}

const page = (chapter: number, slug: string, n: number): StartAt => ({
  kind: 'page',
  chapter,
  position: { chapter: slug, page: n },
})

describe('starting again', () => {
  it('keeps the book and chapter on show while a new place in the same book loads', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.start('essays', { kind: 'offset', chapter: 1, position: { chapter: 'self', page: 1 }, offset: 0 })
    expect(t.state()).toMatchObject({ status: 'loading', book: { slug: 'essays' }, chapter: { index: 0 }, page: null })
    await flush()
    expect(t.state()).toMatchObject({ status: 'playing', chapter: { index: 1 } })
  })

  it('shows nothing of the old book while another book loads', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.start('other', { kind: 'saved' })
    expect(t.state()).toMatchObject({ status: 'loading', book: null, chapter: null })
  })
})

describe('priming at start', () => {
  const primeCounter = () => {
    const primes = { count: 0 }
    const speaker: Speaker = { speak: () => {}, stop: () => {}, prime: () => void primes.count++, close: () => {} }
    return { speaker, primes }
  }

  it.each([
    ['without a cloud choice', {}],
    ['with a cloud choice', { en: `${CLOUD_VOICE_PREFIX}Aria01` }],
  ])('primes every speaker once on the press, %s', async (_, choices) => {
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify(choices))
    const device = primeCounter()
    const cloud = primeCounter()
    const folio = primeCounter()
    const ra = createReadAloud({
      speaker: device.speaker,
      cloudSpeaker: cloud.speaker,
      localSpeaker: folio.speaker,
      loadCloudVoices: () => new Promise(() => {}),
      loadVoices: async () => [local, online],
      fetchChapter: async (_s, index) => {
        const chapter = speechChapter(book, index)
        return chapter ? { ok: true, data: { book: bookInfo, chapter } } : { ok: false, reason: 'failed' }
      },
      storage,
      onState: () => {},
      arbiter: fakeArbiter(),
      locale: 'en-US',
    })
    ra.start('essays', page(0, 'history', 2))
    expect([device.primes.count, cloud.primes.count, folio.primes.count]).toEqual([1, 1, 1])
  })
})

describe('starting', () => {
  it("says the chapter's title on its first page, then reads its first sentence, marking it", async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    expect(t.texts()).toEqual(['Chapter 1. History.'])
    expect(t.state()).toMatchObject({ status: 'playing', utterance: null, following: true })
    expect(t.state().page).toMatchObject({ index: 0, href: '/read/essays/history', label: 'Ch. 1 · p. 1' })
    await t.end()
    expect(t.texts().at(-1)).toBe('One.')
    expect(t.state().utterance).toEqual({ start: 0, end: 4, text: 'One.' })
    expect(t.state().book?.title).toBe('Essays')
    expect(t.state().chapter).toMatchObject({ index: 0, title: 'History', chapterCount: 2 })
  })

  it("starts at a later page's first sentence, without the title", async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    expect(t.texts()).toEqual(['Three.'])
    expect(t.state().page?.index).toBe(1)
  })

  it('carries on from the saved sentence when it is on this page, and from the page start otherwise', async () => {
    const storage = memoryStorage()
    writePosition(storage, 'essays', { chapter: 0, position: { chapter: 'history', page: 1 }, offset: 5, at: 1 })
    const t = setup({ storage })
    await t.start(page(0, 'history', 1))
    expect(t.texts()).toEqual(['Two.'])
    const other = setup({ storage })
    await other.start(page(0, 'history', 2))
    expect(other.texts()).toEqual(['Three.'])
  })

  it('starts from the saved position on the book page, or the first chapter', async () => {
    const storage = memoryStorage()
    const fresh = setup({ storage })
    await fresh.start({ kind: 'saved' })
    expect(fresh.texts()).toEqual(['Chapter 1. History.'])
    writePosition(storage, 'essays', { chapter: 1, position: { chapter: 'self', page: 1 }, offset: 0, at: 1 })
    const saved = setup({ storage })
    await saved.start({ kind: 'saved' })
    expect(saved.texts()).toEqual(['Chapter 2. Self.'])
  })

  it('starts from the saved sentence on the book page, wherever in the chapter it is', async () => {
    const storage = memoryStorage()
    writePosition(storage, 'essays', { chapter: 0, position: { chapter: 'history', page: 2 }, offset: 0, at: 1 })
    const laterPage = setup({ storage })
    await laterPage.start({ kind: 'saved' })
    expect(laterPage.texts()).toEqual(['Three.'])
    writePosition(storage, 'essays', { chapter: 0, position: { chapter: 'history', page: 1 }, offset: 5, at: 2 })
    const midPage = setup({ storage })
    await midPage.start({ kind: 'saved' })
    expect(midPage.texts()).toEqual(['Two.'])
  })

  it('takes no offset from a sentence saved on another page', async () => {
    const storage = memoryStorage()
    writePosition(storage, 'essays', { chapter: 0, position: { chapter: 'history', page: 2 }, offset: 5, at: 1 })
    const t = setup({ storage })
    await t.start(page(0, 'history', 1))
    expect(t.texts()).toEqual(['Chapter 1. History.'])
  })

  it('starts at the sentence a selection starts in, without the title', async () => {
    const t = setup()
    await t.start({ kind: 'offset', chapter: 0, position: { chapter: 'history', page: 1 }, offset: 6 })
    expect(t.texts()).toEqual(['Two.'])
  })

  it('picks the best voice, the remembered one for the language, and the remembered speed', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    expect(t.said[0]).toMatchObject({ voice: 'Online (Natural)', rate: 1, lang: 'en-US' })
    expect(t.state().voices.map((v) => v.name)).toEqual(['Online (Natural)', 'Local'])
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: 'Local' }))
    storage.setItem(SPEED_KEY, '1.5')
    const remembered = setup({ storage })
    await remembered.start(page(0, 'history', 2))
    expect(remembered.said[0]).toMatchObject({ voice: 'Local', rate: 1.5 })
  })

  it('picks an on-device voice by itself for a private book', async () => {
    const slug = privateBookSlug('00000000-0000-4000-8000-000000000000')
    const t = setup({
      fetch: async (_s, index) => {
        const chapter = speechChapter(book, index)
        return chapter ? { ok: true, data: { book: { ...bookInfo, slug }, chapter } } : { ok: false, reason: 'failed' }
      },
    })
    await t.start(page(0, 'history', 2), slug)
    expect(t.said[0]?.voice).toBe('Local')
  })

  it('reads with the browser default voice when the device lists none', async () => {
    const t = setup({ voices: [] })
    await t.start(page(0, 'history', 2))
    expect(t.said[0]).toMatchObject({ voice: null, lang: 'en' })
  })

  it('closes and says so when the device has no voice for the language', async () => {
    const t = setup({ voices: [voice('Yelda', { lang: 'tr-TR' })] })
    await t.start(page(0, 'history', 1))
    expect(t.texts()).toEqual([])
    expect(t.state()).toMatchObject({ book: null, problem: { kind: 'no-voice', language: 'en' } })
  })

  it('closes on a 404, and on a failed first load, saying why', async () => {
    const missing = setup()
    await missing.start(page(0, 'x', 1), 'gone')
    expect(missing.state()).toMatchObject({ book: null, problem: { kind: 'unavailable' } })
    const offline = setup({ fetch: async () => Promise.reject(new Error('offline')) })
    await offline.start(page(0, 'history', 1))
    expect(offline.state()).toMatchObject({ book: null, problem: { kind: 'load-failed' } })
  })
})

describe('reading on', () => {
  it('goes from page to page, fetches the next chapter on the last page, and says its title', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    await t.end()
    await t.end()
    expect(t.state().page?.index).toBe(0)
    expect(t.fetches).toEqual([0])
    await t.end()
    expect(t.texts().at(-1)).toBe('Three.')
    expect(t.state().page).toMatchObject({ index: 1, href: '/read/essays/history/2' })
    expect(t.fetches).toEqual([0, 1])
    await t.end()
    expect(t.texts().at(-1)).toBe('Chapter 2. Self.')
    expect(t.state().chapter?.index).toBe(1)
    await t.end()
    expect(t.texts().at(-1)).toBe('Four.')
  })

  it('says "Code example." for a code block, marking it whole', async () => {
    const t = setup()
    await t.start(page(1, 'self', 1))
    await t.end()
    await t.end()
    expect(t.texts().at(-1)).toBe('Code example.')
    expect(t.state().utterance).toEqual({ start: 5, end: 14, text: 'let x = 1' })
  })

  it("gives the sentence's own words on the page, a note's marker kept, while the voice passes over it", async () => {
    const noted: ChapterBook = {
      ...book,
      chapters: [
        {
          id: 'c1',
          slug: 'history',
          title: 'History',
          pages: [
            '<p>One mind<sup class="note-ref"><button type="button" data-note="1">7</button></sup> for all.</p>' +
              '<aside class="notes" role="doc-endnotes"><ol><li data-note-body="1"><p>Said.</p></li></ol></aside>',
          ],
        },
      ],
    }
    const t = setup({ content: noted })
    await t.start(page(0, 'history', 1))
    await t.end()
    expect(t.texts().at(-1)).toBe('One mind for all.')
    expect(t.state().utterance).toEqual({ start: 0, end: 18, text: 'One mind7 for all.' })
  })

  it("stops at the end of the book and marks it finished, so the next start is the book's beginning", async () => {
    const onSaved = vi.fn()
    const t = setup({ onSaved })
    await t.start(page(1, 'self', 1))
    t.tick(7)
    await t.end()
    await t.end()
    await t.end()
    expect(t.state()).toMatchObject({ status: 'ended', problem: { kind: 'end-of-book' } })
    expect(JSON.parse(t.storage.getItem(positionKey('essays')) ?? 'null')).toEqual({ v: 1, done: true, at: 7 })
    expect(readPosition(t.storage, 'essays')).toBeNull()
    expect(onSaved).toHaveBeenLastCalledWith('essays', null)
    t.readAloud.toggle()
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 1. History.')
  })

  it('moves on after a failed sentence, and stops after three in a row', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    await t.end()
    await t.fail()
    expect(t.texts().at(-1)).toBe('Two.')
    await t.end()
    expect(t.texts().at(-1)).toBe('Three.')
    await t.fail()
    await t.fail()
    expect(t.state().status).toBe('playing')
    await t.fail()
    expect(t.state()).toMatchObject({ status: 'paused', problem: { kind: 'voice-failed' } })
    t.readAloud.toggle()
    expect(t.state()).toMatchObject({ status: 'playing', problem: null })
  })

  it('pauses on the sentence a device voice was cut off in when the page was hidden, and says it again', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    await t.end()
    const cutOff = t.texts().at(-1)
    const spoken = t.texts().length
    await t.fail({ kind: 'hidden' })
    expect(t.state()).toMatchObject({ status: 'paused', problem: { kind: 'hidden' } })
    expect(t.texts()).toHaveLength(spoken)
    t.readAloud.toggle()
    expect(t.state()).toMatchObject({ status: 'playing', problem: null })
    expect(t.texts().at(-1)).toBe(cutOff)
  })

  it('looks two utterances ahead whatever the voice, ending at the next chapter’s intro, with no text yet', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    const history = (page: number, start: number, end: number) => ({
      book: 'essays',
      chapter: 0,
      position: { chapter: 'history', page },
      start,
      end,
    })
    expect(t.aheads.at(-1)).toEqual([
      { text: 'One.', ref: history(1, 0, 4) },
      { text: 'Two.', ref: history(1, 5, 9) },
    ])
    await t.end()
    await t.end()
    expect(t.texts().at(-1)).toBe('Two.')
    expect(t.aheads.at(-1)).toEqual([
      { text: 'Three.', ref: history(2, 0, 6) },
      { ref: { book: 'essays', chapter: 1, intro: true } },
    ])
    await t.end()
    expect(t.aheads.at(-1)).toEqual([{ ref: { book: 'essays', chapter: 1, intro: true } }])
  })

  it('stops for good when the next chapter fails to load, and Retry goes on', async () => {
    let failing = true
    const t = setup({
      fetch: async (_s, index) => {
        if (index === 1 && failing) return { ok: false, reason: 'failed' }
        const chapter = speechChapter(book, index)
        return chapter ? { ok: true, data: { book: bookInfo, chapter } } : { ok: false, reason: 'not-found' }
      },
    })
    await t.start(page(0, 'history', 2))
    await t.end()
    expect(t.state()).toMatchObject({ status: 'error', problem: { kind: 'load-failed' } })
    expect(t.state().book?.title).toBe('Essays')
    failing = false
    t.readAloud.retry()
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 2. Self.')
  })

  it('Play after a failed load tries again, as Retry does', async () => {
    let failing = true
    const t = setup({
      fetch: async (_s, index) => {
        if (index === 1 && failing) return { ok: false, reason: 'failed' }
        const chapter = speechChapter(book, index)
        return chapter ? { ok: true, data: { book: bookInfo, chapter } } : { ok: false, reason: 'not-found' }
      },
    })
    await t.start(page(0, 'history', 2))
    await t.end()
    expect(t.state().problem).toEqual({ kind: 'load-failed' })
    failing = false
    t.readAloud.toggle()
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 2. Self.')
  })

  it('passes over a chapter with nothing to say, and ends on one', async () => {
    const withEmpty: ChapterBook = {
      kind: 'chapter',
      slug: 'essays',
      chapters: [
        { id: 'c1', slug: 'one', title: 'One', pages: ['<p>First.</p>'] },
        { id: 'c2', slug: 'blank', title: 'Blank', pages: ['<p>* * *</p>'] },
        { id: 'c3', slug: 'three', title: 'Three', pages: ['<p>Last.</p>'] },
        { id: 'c4', slug: 'coda', title: 'Coda', pages: ['<p>—</p>'] },
      ],
    }
    const t = setup({ content: withEmpty })
    await t.start(page(0, 'one', 1))
    await t.end()
    await t.end()
    expect(t.texts().at(-1)).toBe('Chapter 3. Three.')
    await t.end()
    await t.end()
    expect(t.texts().at(-1)).toBe('Last.')
    expect(t.state()).toMatchObject({ status: 'ended', problem: { kind: 'end-of-book' } })
  })

  it('closes when a later chapter is a 404 (a private book after sign-out)', async () => {
    const t = setup({
      fetch: async (_s, index) => {
        const chapter = index === 0 ? speechChapter(book, 0) : null
        return chapter ? { ok: true, data: { book: bookInfo, chapter } } : { ok: false, reason: 'not-found' }
      },
    })
    await t.start(page(0, 'history', 2))
    await t.end()
    expect(t.state()).toMatchObject({ book: null, problem: { kind: 'unavailable' } })
  })
})

describe('the reader’s pronunciation list', () => {
  const list = [{ phrase: 'two', say: 'too' }]
  const answering =
    (replacements?: SpeechChapterData['replacements']) =>
    async (_slug: string, index: number): Promise<FetchResult> => {
      const chapter = speechChapter(book, index)
      if (!chapter) return { ok: false, reason: 'not-found' }
      return { ok: true, data: { book: bookInfo, chapter, ...(replacements ? { replacements } : {}) } }
    }

  it('is said by a device voice as the server sent it, the page’s own words still marked, and kept for later', async () => {
    const t = setup({ fetch: answering(list) })
    await t.start(page(0, 'history', 1))
    await t.end()
    await t.end()
    expect(t.texts()).toEqual(['Chapter 1. History.', 'One.', 'too.'])
    expect(t.state().utterance?.text).toBe('Two.')
    expect(readReplacements(t.storage)).toEqual(list)
  })

  it('is the copy kept in this browser when a chapter comes without one, as offline', async () => {
    const storage = memoryStorage()
    writeReplacements(storage, [...list, { phrase: 'history', say: 'his story' }])
    const t = setup({ fetch: answering(), storage })
    await t.start(page(0, 'history', 1))
    await t.end()
    await t.end()
    expect(t.texts()).toEqual(['Chapter 1. his story.', 'One.', 'too.'])
  })

  it('is empty once the server says so, whatever the copy held', async () => {
    const storage = memoryStorage()
    writeReplacements(storage, list)
    const t = setup({ fetch: answering([]), storage })
    await t.start(page(0, 'history', 1))
    await t.end()
    await t.end()
    expect(t.texts().at(-1)).toBe('Two.')
    expect(readReplacements(storage)).toEqual([])
  })
})

describe('controls', () => {
  it('pause cancels the sentence, and play says it again from its start', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.toggle()
    expect(t.state().status).toBe('paused')
    expect(t.stops()).toBeGreaterThan(0)
    t.readAloud.toggle()
    expect(t.texts()).toEqual(['Three.', 'Three.'])
    expect(t.state().status).toBe('playing')
  })

  it('pause() holds the book for an aside, which leaves the position as it was', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    await t.end()
    await t.end()
    expect(t.texts()).toEqual(['Chapter 1. History.', 'One.', 'Two.'])
    const before = t.state()
    t.readAloud.pause()
    expect(t.state().status).toBe('paused')
    const aside = createAside({
      speaker: t.speaker,
      loadVoices: async () => [local],
      downloaded: async () => [],
      storage: t.storage,
      pauseBook: () => {
        t.readAloud.pause()
        return () => false
      },
    })
    aside.say(
      ['An answer.'],
      { lang: 'en', privateBook: false },
      { onIdle: () => {}, onFailed: () => {}, onInterrupted: () => {} },
    )
    await flush()
    await t.end()
    expect(t.texts()).toEqual(['Chapter 1. History.', 'One.', 'Two.', 'An answer.'])
    expect([t.state().page, t.state().utterance, t.state().chapter]).toEqual([
      before.page,
      before.utterance,
      before.chapter,
    ])
    expect(readPosition(t.storage, 'essays')?.offset).toBe(before.utterance?.start)
    t.readAloud.toggle()
    expect(t.texts().at(-1)).toBe('Two.')
    t.readAloud.toggle()
    const stops = t.stops()
    t.readAloud.pause()
    expect(t.stops()).toBe(stops)
  })

  it('goes to the previous and next sentence, across pages, and skips the title', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    t.readAloud.nextSentence()
    expect(t.texts().at(-1)).toBe('One.')
    t.readAloud.nextSentence()
    t.readAloud.nextSentence()
    expect(t.texts().at(-1)).toBe('Three.')
    t.readAloud.prevSentence()
    expect(t.texts().at(-1)).toBe('Two.')
    t.readAloud.prevSentence()
    t.readAloud.prevSentence()
    expect(t.texts().at(-1)).toBe('One.')
    t.readAloud.toggle()
    t.readAloud.nextSentence()
    expect(t.texts().at(-1)).toBe('One.')
    expect(t.state().utterance).toEqual({ start: 5, end: 9, text: 'Two.' })
  })

  it("goes on to the next chapter from a chapter's last sentence", async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.nextSentence()
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 2. Self.')
  })

  it('goes to the next and previous chapter, with its title', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.nextChapter()
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 2. Self.')
    t.readAloud.nextChapter()
    await flush()
    expect(t.state().chapter?.index).toBe(1)
    t.readAloud.prevChapter()
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 1. History.')
  })

  it('stays on the first chapter for Previous chapter, and restarts the first sentence for Previous sentence', async () => {
    const t = setup()
    await t.start({ kind: 'offset', chapter: 0, position: { chapter: 'history', page: 1 }, offset: 0 })
    t.readAloud.prevChapter()
    await flush()
    expect(t.fetches).toEqual([0])
    expect(t.state()).toMatchObject({ status: 'playing', book: { slug: 'essays' }, chapter: { index: 0 } })
    t.readAloud.prevSentence()
    expect(t.texts()).toEqual(['One.', 'One.'])
  })

  it('reads any chapter from its start, and keeps an index past either end to the book', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.toggle()
    expect(t.state().status).toBe('paused')
    t.readAloud.toChapter(1)
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 2. Self.')
    expect(t.state()).toMatchObject({ status: 'playing', chapter: { index: 1 }, page: { index: 0 } })
    t.readAloud.toChapter(0)
    await flush()
    expect(t.texts().at(-1)).toBe('Chapter 1. History.')
    expect(t.state().page?.index).toBe(0)
    t.readAloud.toChapter(99)
    await flush()
    expect(t.state().chapter?.index).toBe(1)
    t.readAloud.toChapter(-3)
    await flush()
    expect(t.state().chapter?.index).toBe(0)
  })

  it('does nothing for Chapters before a book is loaded', () => {
    const t = setup()
    t.readAloud.toChapter(1)
    expect(t.state().book).toBeNull()
    expect(t.texts()).toEqual([])
  })

  it('seeks by fraction of the chapter, and reports progress and time left', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    expect(t.state().fraction).toBe(0)
    expect(t.state().minutesLeft).toBe(1)
    t.readAloud.seekFraction(0.99)
    expect(t.texts().at(-1)).toBe('Three.')
    expect(t.state().fraction).toBeCloseTo(8 / 14)
  })

  it('estimates the time left at the speed', async () => {
    const long: ChapterBook = {
      kind: 'chapter',
      slug: 'essays',
      chapters: [
        {
          id: 'c1',
          slug: 'history',
          title: 'History',
          pages: [`<p>${'This is a sentence of words. '.repeat(70)}</p>`],
        },
      ],
    }
    const t = setup({ content: long })
    await t.start(page(0, 'history', 1))
    expect(t.state().minutesLeft).toBe(3)
    t.readAloud.setRate(2)
    expect(t.state().minutesLeft).toBe(2)
  })

  it('restarts the sentence with a new speed or voice, and remembers both', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.setRate(1.25)
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', rate: 1.25 })
    expect(t.storage.getItem(SPEED_KEY)).toBe('1.25')
    t.readAloud.setVoice('Local')
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', voice: 'Local' })
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: 'Local' })
    t.readAloud.setVoice('gone')
    expect(t.state().voice?.name).toBe('Local')
  })

  it('takes a new speed while paused without saying anything', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.toggle()
    t.readAloud.setRate(1.5)
    expect(t.texts()).toEqual(['Three.'])
    expect(t.state()).toMatchObject({ status: 'paused', rate: 1.5 })
  })

  it('turns following off and on', async () => {
    const t = setup()
    await t.start(page(0, 'history', 2))
    t.readAloud.setFollowing(false)
    expect(t.state().following).toBe(false)
    t.readAloud.setFollowing(true)
    expect(t.state().following).toBe(true)
  })

  it('saves the position as it reads, at most every 5 seconds, and on pause and close', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    await t.end()
    expect(readPosition(t.storage, 'essays')).toMatchObject({ chapter: 0, offset: 0 })
    await t.end()
    expect(readPosition(t.storage, 'essays')?.offset).toBe(0)
    t.tick(SAVE_EVERY_MS)
    t.readAloud.nextSentence()
    expect(readPosition(t.storage, 'essays')).toMatchObject({
      chapter: 0,
      position: { chapter: 'history', page: 2 },
      offset: 0,
    })
    t.readAloud.prevSentence()
    t.readAloud.toggle()
    expect(readPosition(t.storage, 'essays')?.offset).toBe(5)
    t.readAloud.toggle()
    t.readAloud.nextSentence()
    t.readAloud.close()
    expect(readPosition(t.storage, 'essays')?.position).toEqual({ chapter: 'history', page: 2 })
    expect(t.state().book).toBeNull()
  })

  it('finishes the sentence and pauses for the sleep timer, or pauses at the end of the chapter', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    await t.end()
    t.readAloud.stopAfterSentence()
    await t.end()
    expect(t.state().status).toBe('paused')
    expect(t.texts().at(-1)).toBe('One.')
    expect(t.arbiter.readAloudSlept).toHaveBeenCalledOnce()

    const chapterEnd = setup()
    await chapterEnd.start(page(0, 'history', 2))
    chapterEnd.arbiter.endOfChapter()
    await chapterEnd.end()
    expect(chapterEnd.state()).toMatchObject({ status: 'paused', chapter: { index: 1 } })
    expect(chapterEnd.texts()).toEqual(['Three.'])
    expect(chapterEnd.arbiter.partEnded.mock.results.filter((r) => r.value === 'stop')).toHaveLength(1)
    chapterEnd.readAloud.toggle()
    expect(chapterEnd.texts().at(-1)).toBe('Chapter 2. Self.')
  })

  it('stops for the sleep timer once: Play afterwards reads on', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    await t.end()
    t.readAloud.stopAfterSentence()
    await t.end()
    expect(t.state().status).toBe('paused')
    t.readAloud.toggle()
    await t.end()
    expect(t.texts().slice(-2)).toEqual(['One.', 'Two.'])
    expect(t.state().status).toBe('playing')

    const threeChapters: ChapterBook = {
      ...book,
      chapters: [...book.chapters, { id: 'c3', slug: 'coda', title: 'Coda', pages: ['<p>Five.</p>'] }],
    }
    const chapterEnd = setup({ content: threeChapters })
    await chapterEnd.start(page(0, 'history', 2))
    chapterEnd.arbiter.endOfChapter()
    await chapterEnd.end()
    expect(chapterEnd.state()).toMatchObject({ status: 'paused', chapter: { index: 1 } })
    chapterEnd.readAloud.toggle()
    await chapterEnd.end()
    await chapterEnd.end()
    await chapterEnd.end()
    expect(chapterEnd.texts().at(-1)).toBe('Chapter 3. Coda.')
    expect(chapterEnd.state()).toMatchObject({ status: 'playing', chapter: { index: 2 } })
    expect(chapterEnd.arbiter.partEnded.mock.results.filter((r) => r.value === 'stop')).toHaveLength(1)
  })

  it('tells the arbiter it closed only when it had a book open', async () => {
    const t = setup()
    t.readAloud.close()
    expect(t.arbiter.closed).not.toHaveBeenCalled()
    await t.start(page(0, 'history', 1))
    t.readAloud.close()
    expect(t.arbiter.closed).toHaveBeenCalledOnce()
  })

  it('asks the arbiter before starting, and reports when it plays', async () => {
    const t = setup()
    await t.start(page(0, 'history', 1))
    expect(t.arbiter.beforeReadAloud).toHaveBeenCalledOnce()
    expect(t.arbiter.playing).toHaveBeenLastCalledWith('read-aloud', true)
    t.readAloud.pause()
    expect(t.arbiter.playing).toHaveBeenLastCalledWith('read-aloud', false)
  })

  it('ignores a late answer for a book it is no longer reading', async () => {
    let release: (r: FetchResult) => void = () => {}
    const t = setup({ fetch: () => new Promise((r) => (release = r)) })
    t.readAloud.start('essays', page(0, 'history', 1))
    t.readAloud.close()
    const chapter = speechChapter(book, 0)
    if (chapter) release({ ok: true, data: { book: bookInfo, chapter } })
    await flush()
    expect(t.texts()).toEqual([])
    expect(t.state().book).toBeNull()
  })
})

describe('onSaved', () => {
  it('hears each saved position with its time, as stored', async () => {
    const onSaved = vi.fn()
    const t = setup({ onSaved })
    t.tick(1000)
    await t.start(page(0, 'history', 1))
    await t.end()
    expect(onSaved).toHaveBeenCalledTimes(1)
    const [book, saved] = onSaved.mock.calls[0] ?? []
    expect(book).toBe('essays')
    expect(saved).toMatchObject({ chapter: 0, position: { chapter: 'history', page: 1 }, at: 1000 })
    expect(readPosition(t.storage, 'essays')).toEqual({ v: 1, ...saved })
  })
})

describe('OpenAI and endpoint voices', () => {
  const KEYS: KeyVoicesState = {
    state: 'ready',
    openai: ['alloy', 'marin'],
    endpoint: { host: 'kokoro.example', voices: ['af_heart'] },
  }
  const ELEVEN: SpeechVoicesState = {
    state: 'ready',
    model: 'eleven_v4',
    voices: [{ id: 'Aria01', name: 'Aria', accent: null, gender: null, languages: ['en'] }],
  }
  const MARIN = 'openai:marin'

  it('lists them beside the ElevenLabs voices once loaded, and reads with one once it is picked', async () => {
    const t = setup({ cloud: async () => ELEVEN, keys: async () => KEYS })
    expect(t.state().keyVoices).toEqual([])
    await t.start(page(0, 'history', 2))
    expect(t.keyLoads).toEqual(['essays'])
    expect(t.state().keyVoices.map((v) => [v.name, v.voiceURI, v.labels])).toEqual([
      ['Alloy', 'openai:alloy', 'OpenAI'],
      ['Marin', MARIN, 'OpenAI'],
      ['af_heart', 'endpoint:af_heart', 'kokoro.example'],
    ])
    expect(t.state()).toMatchObject({ engine: 'device' })
    t.readAloud.setVoice('endpoint:af_heart')
    expect(t.state()).toMatchObject({ engine: 'cloud', voice: { voiceURI: 'endpoint:af_heart' } })
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'cloud', voice: 'af_heart' })
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: 'endpoint:af_heart' })
  })

  it('waits for their list to read with a remembered OpenAI voice', async () => {
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: MARIN }))
    const answer = Promise.withResolvers<KeyVoicesState>()
    const t = setup({ cloud: () => new Promise(() => {}), keys: () => answer.promise, storage })
    await t.start(page(0, 'history', 2))
    expect(t.said).toEqual([])
    answer.resolve(KEYS)
    await flush()
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'cloud', voice: 'Marin' })
    expect(t.state().cloudVoices).toBe('loading')
  })

  it('reads with the device voice when the remembered OpenAI voice is no longer offered', async () => {
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: MARIN }))
    const t = setup({ keys: async () => ({ state: 'ready', openai: null, endpoint: null }), storage })
    await t.start(page(0, 'history', 2))
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'device' })
  })

  it('leaves the ElevenLabs voices as they are when their own list fails', async () => {
    for (const keys of [() => Promise.reject(new Error('offline')), async () => ({ state: 'unavailable' }) as const]) {
      const t = setup({ cloud: async () => ELEVEN, keys })
      await t.start(page(0, 'history', 2))
      expect(t.state().keyVoices).toEqual([])
      const list = t.state().cloudVoices
      expect(Array.isArray(list) && list.map((v) => v.voiceURI)).toEqual(['elevenlabs:Aria01'])
    }
  })

  it('drops a list that arrives after the reader closed read aloud or moved to another book', async () => {
    const pending = Promise.withResolvers<KeyVoicesState>()
    const answers = [pending.promise, Promise.resolve<KeyVoicesState>({ state: 'ready', openai: null, endpoint: null })]
    const t = setup({ keys: () => answers.shift() ?? pending.promise })
    await t.start(page(0, 'history', 2))
    t.readAloud.close()
    pending.resolve(KEYS)
    await flush()
    expect(t.state().keyVoices).toEqual([])
    await t.start(page(0, 'history', 2))
    expect(t.state().keyVoices).toEqual([])
  })

  it('carries the provider of the voice that failed in its problem', async () => {
    const t = setup({ keys: async () => KEYS })
    await t.start(page(0, 'history', 2))
    t.readAloud.setVoice('endpoint:af_heart')
    await t.fail({ kind: 'cloud', code: 'unreachable', provider: 'compatible' })
    expect(t.state()).toMatchObject({
      status: 'paused',
      problem: { kind: 'cloud', code: 'unreachable', provider: 'compatible' },
    })
    t.readAloud.setVoice(MARIN)
    expect(t.state().problem).toBeNull()
  })

  it('forgets an OpenAI voice OpenAI no longer has', async () => {
    const t = setup({ keys: async () => KEYS })
    await t.start(page(0, 'history', 2))
    t.readAloud.setVoice(MARIN)
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: MARIN })
    await t.fail({ kind: 'cloud', code: 'voice_gone', provider: 'openai' })
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({})
  })
})

describe('ElevenLabs voices', () => {
  const VOICES: SpeechVoicesState = {
    state: 'ready',
    model: 'eleven_v4',
    voices: [
      { id: 'Ben02', name: 'Ben', accent: 'american', gender: 'male', languages: ['en'] },
      { id: 'Aria01', name: 'Aria', accent: 'british', gender: 'female', languages: ['en'] },
    ],
  }
  const ready = () => Promise.resolve(VOICES)
  const ARIA = 'elevenlabs:Aria01'
  const history1 = { book: 'essays', chapter: 0, position: { chapter: 'history', page: 1 } }

  function later() {
    let resolve: (s: SpeechVoicesState) => void = () => {}
    const answer = new Promise<SpeechVoicesState>((r) => {
      resolve = r
    })
    return { answer: () => answer, resolve }
  }

  it('lists the reader’s voices beside the device’s, and never picks one by itself', async () => {
    const t = setup({ cloud: ready })
    expect(t.state().cloudVoices).toBe('off')
    t.readAloud.start('essays', page(0, 'history', 2))
    expect(t.state().cloudVoices).toBe('loading')
    await flush()
    const list = t.state().cloudVoices
    expect(Array.isArray(list) && list.map((v) => [v.name, v.voiceURI, v.labels, v.engine])).toEqual([
      ['Aria', ARIA, 'British · female', 'cloud'],
      ['Ben', 'elevenlabs:Ben02', 'American · male', 'cloud'],
    ])
    expect(t.state().cloudModel).toBe('eleven_v4')
    expect(t.state()).toMatchObject({ engine: 'device', voice: { name: 'Online (Natural)' } })
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'device' })
  })

  it('reads with the cloud speaker once one is picked, with the utterance’s place and the next one’s', async () => {
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 1))
    t.readAloud.setVoice(ARIA)
    expect(t.primes.count).toBe(2)
    expect(t.state().engine).toBe('cloud')
    expect(t.said.at(-1)).toMatchObject({ text: 'Chapter 1. History.', engine: 'cloud', voice: 'Aria' })
    const one = { ...history1, start: 0, end: 4 }
    const two = { ...history1, start: 5, end: 9 }
    const three = { book: 'essays', chapter: 0, position: { chapter: 'history', page: 2 }, start: 0, end: 6 }
    expect(t.cloudSaid.at(-1)).toEqual({
      ref: { book: 'essays', chapter: 0, intro: true },
      ahead: [
        { text: 'One.', ref: one },
        { text: 'Two.', ref: two },
      ],
      model: 'eleven_v4',
    })
    await t.end()
    expect(t.cloudSaid.at(-1)).toEqual({
      ref: one,
      ahead: [
        { text: 'Two.', ref: two },
        { text: 'Three.', ref: three },
      ],
      model: 'eleven_v4',
    })
    await t.end()
    await t.end()
    expect(t.said.at(-1)?.text).toBe('Three.')
    expect(t.cloudSaid.at(-1)?.ahead).toEqual([{ ref: { book: 'essays', chapter: 1, intro: true } }])
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: ARIA })
  })

  it('waits for the list to read with a remembered ElevenLabs voice, priming on the press', async () => {
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: ARIA }))
    const list = later()
    const t = setup({ cloud: list.answer, storage })
    await t.start(page(0, 'history', 2))
    expect(t.primes.count).toBe(1)
    expect(t.said).toEqual([])
    list.resolve(VOICES)
    await flush()
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'cloud', voice: 'Aria' })
  })

  it('reads with the device voice when the list fails, and Retry asks again', async () => {
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: ARIA }))
    let answer: SpeechVoicesState = { state: 'unavailable' }
    const t = setup({ cloud: () => Promise.resolve(answer), storage })
    await t.start(page(0, 'history', 2))
    expect(t.state().cloudVoices).toBe('failed')
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'device' })
    answer = VOICES
    t.readAloud.retryCloudVoices()
    expect(t.state().cloudVoices).toBe('loading')
    await flush()
    expect(Array.isArray(t.state().cloudVoices)).toBe(true)
    expect(t.cloudLoads).toEqual(['essays', 'essays'])
    t.readAloud.retryCloudVoices()
    await t.start(page(0, 'history', 1))
    expect(t.cloudLoads).toEqual(['essays', 'essays'])
  })

  it('says why there are none: signed out, no key, a key that can’t list voices', async () => {
    for (const [answer, shown] of [
      [{ state: 'signed_out' }, 'off'],
      [{ state: 'no_key' }, 'no-key'],
      [{ state: 'permission' }, 'permission'],
      [{ state: 'key_rejected' }, 'failed'],
    ] as const) {
      const t = setup({ cloud: () => Promise.resolve(answer) })
      await t.start(page(0, 'history', 2))
      expect(t.state().cloudVoices, answer.state).toBe(shown)
    }
    const thrown = setup({ cloud: () => Promise.reject(new Error('offline')) })
    await thrown.start(page(0, 'history', 2))
    expect(thrown.state().cloudVoices).toBe('failed')
  })

  it('pauses on each ElevenLabs problem and keeps the book open', async () => {
    for (const code of [
      'key_rejected',
      'no_credits',
      'permission',
      'voice_gone',
      'busy',
      'no_key',
      'signed_out',
    ] as const) {
      const t = setup({ cloud: ready })
      await t.start(page(0, 'history', 2))
      t.readAloud.setVoice(ARIA)
      await t.fail({ kind: 'cloud', code, provider: 'elevenlabs' })
      expect(t.state(), code).toMatchObject({
        status: 'paused',
        problem: { kind: 'cloud', code, provider: 'elevenlabs' },
        book: { slug: 'essays' },
      })
    }
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 2))
    t.readAloud.setVoice(ARIA)
    await t.fail({ kind: 'cloud', code: 'rate', provider: 'elevenlabs', retryAt: new Date(5000) })
    expect(t.state().problem).toEqual({ kind: 'cloud', code: 'rate', provider: 'elevenlabs', retryAt: 5000 })
  })

  it('counts a failed request as a failed sentence, and closes on a 404', async () => {
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 1))
    t.readAloud.setVoice(ARIA)
    await t.fail({ kind: 'failed' })
    expect(t.said.at(-1)).toMatchObject({ text: 'One.', engine: 'cloud' })
    await t.fail({ kind: 'not-found' })
    expect(t.state()).toMatchObject({ book: null, problem: { kind: 'unavailable' } })
    expect(t.closes.count).toBe(1)
  })

  it('pauses when the browser blocks the cloud voice, counting no failure and keeping the voice', async () => {
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 2))
    t.readAloud.setVoice(ARIA)
    for (let i = 0; i < MAX_FAILURES; i++) {
      await t.fail({ kind: 'blocked' })
      expect(t.state(), `block ${i}`).toMatchObject({ status: 'paused', problem: { kind: 'blocked' }, engine: 'cloud' })
      t.readAloud.toggle()
      await flush()
      expect(t.said.at(-1), `block ${i}`).toMatchObject({ text: 'Three.', engine: 'cloud' })
    }
    await t.fail({ kind: 'failed' })
    expect(t.state()).toMatchObject({ status: 'playing', problem: null, engine: 'cloud' })
  })

  it('an ElevenLabs problem in the intro says the intro again on Play', async () => {
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 1))
    t.readAloud.setVoice(ARIA)
    await t.fail({ kind: 'cloud', code: 'no_credits', provider: 'elevenlabs' })
    t.readAloud.toggle()
    expect(t.said.at(-1)).toMatchObject({ text: 'Chapter 1. History.' })
  })

  it('Use device voice goes on from the same sentence, keeping the remembered choice', async () => {
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 2))
    t.readAloud.setVoice(ARIA)
    await t.fail({ kind: 'cloud', code: 'no_credits', provider: 'elevenlabs' })
    t.readAloud.useDeviceVoice()
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'device', voice: 'Online (Natural)' })
    expect(t.state()).toMatchObject({ engine: 'device', problem: null, status: 'playing' })
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: ARIA })
  })

  it('Use device voice before anything is loaded only changes the voice', () => {
    const t = setup({ cloud: ready })
    t.readAloud.useDeviceVoice()
    expect(t.said).toEqual([])
    expect(t.state().engine).toBe('device')
  })

  it('forgets a voice ElevenLabs no longer has', async () => {
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 2))
    t.readAloud.setVoice(ARIA)
    await t.fail({ kind: 'cloud', code: 'voice_gone', provider: 'elevenlabs' })
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({})
    t.readAloud.setVoice('elevenlabs:Ben02')
    expect(t.state().problem).toBeNull()
  })

  it('keeps choices for private books apart from catalogue ones', async () => {
    const slug = privateBookSlug('6f1c0000-0000-4000-8000-000000000001')
    const fetch = async (s: string, index: number): Promise<FetchResult> => {
      const chapter = speechChapter(book, index)
      return chapter ? { ok: true, data: { book: { ...bookInfo, slug: s }, chapter } } : { ok: false, reason: 'failed' }
    }
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: ARIA }))
    const t = setup({ cloud: ready, storage, fetch })
    await t.start(page(0, 'history', 2), slug)
    expect(t.said.at(-1)).toMatchObject({ engine: 'device', voice: 'Local' })
    expect(Array.isArray(t.state().cloudVoices)).toBe(true)
    t.readAloud.setVoice(ARIA)
    expect(JSON.parse(storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: ARIA, 'en:private': ARIA })
    t.readAloud.setVoice('Local')
    expect(JSON.parse(storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: ARIA, 'en:private': 'Local' })
    await t.start(page(0, 'history', 2), 'essays')
    expect(t.said.at(-1)).toMatchObject({ engine: 'cloud', voice: 'Aria' })
  })

  it('primes on Play with an ElevenLabs voice, not with a device one', async () => {
    const t = setup({ cloud: ready })
    await t.start(page(0, 'history', 2))
    expect(t.primes.count).toBe(1)
    t.readAloud.toggle()
    t.readAloud.toggle()
    expect(t.primes.count).toBe(1)
    t.readAloud.setVoice(ARIA)
    t.readAloud.toggle()
    t.readAloud.toggle()
    expect(t.primes.count).toBe(3)
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'cloud' })
    t.readAloud.close()
    expect(t.closes.count).toBe(1)
  })
})

describe('the Folio voice', () => {
  const LJ = 'folio:en_US-ljspeech-medium'
  const ljBytes = FOLIO_VOICES.find((v) => v.id === 'en_US-ljspeech-medium')?.bytes ?? 0

  function localSetup(
    options: {
      downloaded?: string[]
      storage?: Storage
      slug?: string
      voices?: VoiceLike[]
      content?: ChapterBook
    } = {},
  ) {
    const said: {
      text: string
      engine: 'device' | 'local'
      voice: string | null
      rate: number
      upcoming?: string[]
    }[] = []
    let handlers: SpeakHandlers | null = null
    const primes = { count: 0 }
    const device: Speaker = {
      speak: (text, opts, h) => {
        said.push({ text, engine: 'device', voice: opts.voice?.name ?? null, rate: opts.rate })
        handlers = h
      },
      stop: () => {
        handlers = null
      },
      prime: () => {},
      close: () => {},
    }
    const localSpeaker = {
      speak: (text: string, opts: SpeakOptions, h: SpeakHandlers) => {
        const upcoming = opts.ahead.flatMap((u) => ('text' in u ? [u.text] : []))
        said.push({ text, engine: 'local', voice: opts.voice?.voiceURI ?? null, rate: opts.rate, upcoming })
        handlers = h
      },
      stop: () => {
        handlers = null
      },
      prime: () => void primes.count++,
      close: () => {},
    }
    const { voiceStore, downloads } = fakeVoiceStore(options.downloaded)
    const storage = options.storage ?? memoryStorage()
    const notices: unknown[] = []
    const slug = options.slug ?? 'essays'
    const content = options.content ?? book
    const readAloud = createReadAloud({
      speaker: device,
      localSpeaker,
      voiceStore,
      loadVoices: async () => options.voices ?? [local, online],
      fetchChapter: async (_s, index) => {
        const chapter = speechChapter(content, index)
        return chapter ? { ok: true, data: { book: { ...bookInfo, slug }, chapter } } : { ok: false, reason: 'failed' }
      },
      storage,
      onState: () => {},
      arbiter: fakeArbiter(),
      onNotice: (n) => notices.push(n),
      locale: 'en-US',
    })
    return {
      readAloud,
      said,
      primes,
      downloads,
      voiceStore,
      storage,
      notices,
      start: async (at: StartAt = page(0, 'history', 2)) => {
        readAloud.start(slug, at)
        await flush()
      },
      end: async () => {
        const h = handlers
        handlers = null
        h?.onEnd()
        await flush()
      },
      fail: async (problem: SpeakProblem) => {
        const h = handlers
        handlers = null
        h?.onError(problem)
        await flush()
      },
    }
  }

  it('is the automatic choice once downloaded, for catalogue and private books, made two ahead', async () => {
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await t.start()
    expect(t.said[0]).toEqual({ text: 'Three.', engine: 'local', voice: LJ, rate: 1, upcoming: [] })
    expect(t.readAloud.state().engine).toBe('local')
    expect(t.readAloud.state().local).toMatchObject({ offer: false, removable: ljBytes })
    expect(t.voiceStore.ensureEngine).toHaveBeenCalled()
    expect(t.primes.count).toBeGreaterThan(0)
    const first = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await first.start({ kind: 'offset', chapter: 0, position: { chapter: 'history', page: 1 }, offset: 0 })
    expect(first.said[0]).toMatchObject({ text: 'One.', upcoming: ['Two.', 'Three.'] })
    const own = localSetup({
      downloaded: ['en_US-ljspeech-medium'],
      slug: privateBookSlug('00000000-0000-4000-8000-000000000000'),
    })
    await own.start()
    expect(own.said[0]).toMatchObject({ engine: 'local', voice: LJ })
  })

  it('lets a remembered device voice win', async () => {
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: 'Online (Natural)' }))
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'], storage })
    await t.start()
    expect(t.said[0]).toMatchObject({ engine: 'device', voice: 'Online (Natural)' })
  })

  it('offers itself while no voice for the language is downloaded, and Not now keeps it hidden', async () => {
    const t = localSetup()
    await t.start()
    expect(t.said[0]?.engine).toBe('device')
    const { local: state } = t.readAloud.state()
    expect(state.offer).toBe(true)
    expect(state.voices.map((v) => [v.id, v.state])).toEqual([
      ['en_US-ljspeech-medium', 'absent'],
      ['en_US-mike-medium', 'absent'],
      ['en_US-kokoro-heart', 'absent'],
      ['en_US-kokoro-michael', 'absent'],
      ['en_GB-cori-medium', 'absent'],
      ['en_GB-alba-medium', 'absent'],
      ['en_GB-kokoro-emma', 'absent'],
      ['en_GB-kokoro-george', 'absent'],
    ])
    expect(state.voices[0]?.bytes).toBe(ljBytes + ENGINE_BYTES)
    t.readAloud.dismissOffer()
    expect(t.readAloud.state().local.offer).toBe(false)
    const again = localSetup({ storage: t.storage })
    await again.start()
    expect(again.readAloud.state().local.offer).toBe(false)
  })

  it('sizes a later voice without the engine, which is already on the device', async () => {
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await t.start()
    const cori = t.readAloud.state().local.voices.find((v) => v.id === 'en_GB-cori-medium')
    expect(cori).toMatchObject({
      state: 'absent',
      bytes: FOLIO_VOICES.find((v) => v.id === 'en_GB-cori-medium')?.bytes,
    })
  })

  it('downloads when asked, switches at the next sentence and remembers it', async () => {
    const t = localSetup()
    await t.start(page(0, 'history', 1))
    expect(t.said.at(-1)?.engine).toBe('device')
    t.readAloud.downloadLocal('en_US-ljspeech-medium')
    t.readAloud.downloadLocal('en_US-ljspeech-medium')
    expect(t.downloads).toHaveLength(1)
    expect(t.readAloud.state().local.offer).toBe(false)
    t.downloads[0]?.progress(45)
    expect(t.readAloud.state().local.voices[0]).toMatchObject({ state: 'downloading', percent: 45 })
    t.downloads[0]?.finish('ok')
    await flush()
    expect(t.notices).toEqual([{ kind: 'ready' }])
    expect(t.readAloud.state()).toMatchObject({ engine: 'local', voice: { voiceURI: LJ } })
    expect(t.said.at(-1)?.engine).toBe('device')
    await t.end()
    await t.end()
    expect(t.said.at(-1)).toMatchObject({ engine: 'local', voice: LJ })
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({ en: LJ, 'en:private': LJ })
  })

  it('brings the offer back and says why when a download fails, and says nothing when cancelled', async () => {
    const t = localSetup()
    await t.start()
    t.readAloud.downloadLocal('en_US-ljspeech-medium')
    t.downloads[0]?.finish('failed')
    await flush()
    expect(t.notices).toEqual([{ kind: 'failed' }])
    expect(t.readAloud.state().local.offer).toBe(true)
    t.readAloud.downloadLocal('en_GB-cori-medium')
    t.downloads[1]?.finish('no_room')
    await flush()
    expect(t.notices.at(-1)).toEqual({
      kind: 'no_room',
      bytes: (FOLIO_VOICES.find((v) => v.id === 'en_GB-cori-medium')?.bytes ?? 0) + ENGINE_BYTES,
    })
    t.readAloud.downloadLocal('en_GB-cori-medium')
    t.readAloud.cancelDownload()
    await flush()
    expect(t.downloads[2]?.signal?.aborted).toBe(true)
    expect(t.notices).toHaveLength(2)
    expect(t.readAloud.state().local.voices[1]?.state).toBe('absent')
  })

  it('pauses on its two problems, and Use device voice goes on from the same sentence', async () => {
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await t.start()
    await t.fail({ kind: 'local', code: 'local_failed' })
    expect(t.readAloud.state()).toMatchObject({ status: 'paused', problem: { kind: 'local', code: 'local_failed' } })
    t.readAloud.useDeviceVoice()
    await flush()
    expect(t.said.at(-1)).toMatchObject({ text: 'Three.', engine: 'device', voice: 'Online (Natural)' })
    const gone = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await gone.start()
    await gone.voiceStore.remove(FOLIO_VOICES)
    await gone.fail({ kind: 'local', code: 'local_missing' })
    expect(gone.readAloud.state().problem).toEqual({ kind: 'local', code: 'local_missing' })
    expect(gone.readAloud.state().local.voices[0]?.state).toBe('absent')
  })

  it('pauses when the browser blocks it, counting no failure and keeping the voice', async () => {
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await t.start()
    for (let i = 0; i < MAX_FAILURES; i++) {
      await t.fail({ kind: 'blocked' })
      expect(t.readAloud.state(), `block ${i}`).toMatchObject({
        status: 'paused',
        problem: { kind: 'blocked' },
        engine: 'local',
      })
      t.readAloud.toggle()
      await flush()
      expect(t.said.at(-1), `block ${i}`).toMatchObject({ text: 'Three.', engine: 'local', voice: LJ })
    }
    await t.fail({ kind: 'failed' })
    expect(t.readAloud.state()).toMatchObject({ status: 'playing', problem: null, engine: 'local' })
  })

  it('says the chapter title again after a problem, rather than passing over it', async () => {
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await t.start(page(0, 'history', 1))
    expect(t.said[0]?.text).toBe('Chapter 1. History.')
    await t.fail({ kind: 'local', code: 'local_failed' })
    t.readAloud.toggle()
    expect(t.said.at(-1)?.text).toBe('Chapter 1. History.')
  })

  it('removes the language’s voices, reading on with the device voice, and offers itself again', async () => {
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await t.start()
    t.readAloud.setVoice(LJ)
    t.readAloud.removeLocal()
    await flush()
    expect(t.voiceStore.remove).toHaveBeenCalled()
    expect(t.readAloud.state()).toMatchObject({ engine: 'device', voice: { name: 'Online (Natural)' } })
    expect(t.readAloud.state().local.offer).toBe(true)
    expect(t.said.at(-1)).toMatchObject({ engine: 'device', text: 'Three.' })
    expect(JSON.parse(t.storage.getItem(VOICE_KEY) ?? '{}')).toEqual({})
  })

  it('removes the language’s voices while a device voice reads, which reads on', async () => {
    const storage = memoryStorage()
    storage.setItem(VOICE_KEY, JSON.stringify({ en: 'Local' }))
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'], storage })
    await t.start()
    const said = t.said.length
    t.readAloud.removeLocal()
    await flush()
    expect(t.readAloud.state()).toMatchObject({ engine: 'device', voice: { name: 'Local' } })
    expect(t.readAloud.state().local).toMatchObject({ offer: true, removable: 0 })
    expect(t.said).toHaveLength(said)
  })

  it('notes a slow device', async () => {
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'] })
    await t.start()
    t.readAloud.noteSlow()
    expect(t.readAloud.state().local.slow).toBe(true)
  })

  it('reads with a downloaded voice when the device has none for the language', async () => {
    const t = localSetup({ downloaded: ['en_GB-cori-medium'], voices: [voice('Yelda', { lang: 'tr-TR' })] })
    t.readAloud.close()
    await t.start()
    expect(t.readAloud.state().problem).toBeNull()
    expect(t.said[0]).toMatchObject({ engine: 'local' })
  })

  it('plays a stored 4× speed at 4× with a Folio voice and 3× with a device voice, keeping 4× when switching back', async () => {
    const long: ChapterBook = {
      kind: 'chapter',
      slug: 'essays',
      chapters: [
        {
          id: 'c1',
          slug: 'history',
          title: 'History',
          pages: [`<p>${'This is a sentence of words. '.repeat(300)}</p>`],
        },
      ],
    }
    const storage = memoryStorage()
    storage.setItem(SPEED_KEY, '4')
    const t = localSetup({ downloaded: ['en_US-ljspeech-medium'], storage, content: long })
    await t.start(page(0, 'history', 1))
    expect(t.said.at(-1)).toMatchObject({ engine: 'local', rate: 4 })
    expect(t.readAloud.state().rate).toBe(4)
    const minutesAt4 = t.readAloud.state().minutesLeft
    t.readAloud.setVoice('Local')
    expect(t.said.at(-1)).toMatchObject({ engine: 'device', rate: 3 })
    expect(t.readAloud.state().rate).toBe(4)
    expect(t.storage.getItem(SPEED_KEY)).toBe('4')
    expect(t.readAloud.state().minutesLeft).toBeGreaterThan(minutesAt4)
    t.readAloud.setVoice(LJ)
    expect(t.said.at(-1)).toMatchObject({ engine: 'local', rate: 4 })
    expect(t.readAloud.state().minutesLeft).toBe(minutesAt4)
  })

  it('is chosen the same way by read aloud and the aside', async () => {
    const own = privateBookSlug('00000000-0000-4000-8000-000000000000')
    const cases: { downloaded: string[]; remembered?: Record<string, string>; slug?: string }[] = [
      { downloaded: [] },
      { downloaded: ['en_US-ljspeech-medium'] },
      { downloaded: ['en_US-ljspeech-medium'], remembered: { en: 'Online (Natural)' } },
      { downloaded: ['en_US-ljspeech-medium', 'en_GB-cori-medium'], remembered: { en: 'folio:en_GB-cori-medium' } },
      { downloaded: ['en_US-ljspeech-medium'], remembered: { en: 'folio:en_GB-cori-medium' } },
      { downloaded: [], remembered: { en: 'Gone' } },
      { downloaded: [], slug: own },
      { downloaded: [], remembered: { en: 'Online (Natural)' }, slug: own },
      { downloaded: ['en_US-ljspeech-medium'], remembered: { [voiceChoiceKey('en', true)]: 'Local' }, slug: own },
    ]
    for (const c of cases) {
      const storage = memoryStorage()
      if (c.remembered) storage.setItem(VOICE_KEY, JSON.stringify(c.remembered))
      const t = localSetup({ downloaded: c.downloaded, storage, slug: c.slug })
      await t.start()
      const aside = createAside({
        speaker: { speak: () => {}, stop: () => {}, prime: () => {}, close: () => {} },
        localSpeaker: { speak: () => {}, stop: () => {}, prime: () => {}, close: () => {} },
        loadVoices: async () => [local, online],
        downloaded: () => t.voiceStore.downloaded(),
        storage,
        locale: 'en-US',
        pauseBook: () => () => false,
      })
      const picked = await aside.voiceFor(bookInfo.language, c.slug !== undefined)
      expect(picked.voice?.voiceURI, JSON.stringify(c)).toBe(t.readAloud.state().voice?.voiceURI)
    }
  })
})

describe('a repository file', () => {
  const KEY = repoSpeechKey('7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f', 'README.md')
  const data = repoSpeechData(
    { id: '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f', owner: 'folio-test', name: 'sample' },
    'README.md',
    { text: 'One. Two.', blocks: [{ start: 0, end: 9, kind: 'text' }] },
    'en-US',
  )
  const fetch = async (slug: string): Promise<FetchResult> =>
    slug === KEY ? { ok: true, data } : { ok: false, reason: 'not-found' }

  it('is read through without keeping a place, and asks for no cloud voices', async () => {
    const onSaved = vi.fn()
    const t = setup({ fetch, onSaved, cloud: async () => ({ state: 'signed_out' }) })
    await t.start({ kind: 'page', chapter: 0, position: { chapter: 'file', page: 1 } }, KEY)
    expect(t.texts()).toEqual(['One.'])
    t.tick(10_000)
    t.readAloud.pause()
    t.readAloud.toggle()
    await flush()
    await t.end()
    await t.end()
    expect(t.state().status).toBe('ended')
    expect(onSaved).not.toHaveBeenCalled()
    expect(t.storage.getItem(positionKey(KEY))).toBeNull()
    expect(t.cloudLoads).toEqual([])
    expect(t.state().cloudVoices).toBe('off')
  })

  it('asks for no OpenAI or endpoint voices either', async () => {
    const t = setup({ fetch, keys: async () => ({ state: 'ready', openai: ['marin'], endpoint: null }) })
    await t.start({ kind: 'page', chapter: 0, position: { chapter: 'file', page: 1 } }, KEY)
    expect(t.keyLoads).toEqual([])
    expect(t.state().keyVoices).toEqual([])
  })
})

describe('a daily review', () => {
  const data = reviewSpeechData(
    '2026-12-08',
    [
      {
        id: 'h1',
        text: 'One.',
        note: null,
        color: 'yellow',
        book: { slug: 'emma', title: 'Emma', author: 'Jane Austen' },
        href: null,
        label: null,
        done: false,
      },
    ],
    'en-US',
    testI18n('en'),
  )
  const KEY = data.book.slug
  const fetch = async (slug: string): Promise<FetchResult> =>
    slug === KEY ? { ok: true, data } : { ok: false, reason: 'not-found' }

  it('is read as a repository file is: no place kept, no chapter intro, and no cloud or key voices', async () => {
    const onSaved = vi.fn()
    const t = setup({
      fetch,
      onSaved,
      cloud: async () => ({ state: 'signed_out' }),
      keys: async () => ({ state: 'ready', openai: ['marin'], endpoint: null }),
    })
    await t.start({ kind: 'page', chapter: 0, position: { chapter: 'review', page: 1 } }, KEY)
    expect(t.texts()).toEqual(['Emma, by Jane Austen.'])
    await t.end()
    expect(t.texts().at(-1)).toBe('One.')
    await t.end()
    expect(t.state().status).toBe('ended')
    expect(onSaved).not.toHaveBeenCalled()
    expect(t.storage.getItem(positionKey(KEY))).toBeNull()
    expect(t.cloudLoads).toEqual([])
    expect(t.keyLoads).toEqual([])
    expect(t.state().cloudVoices).toBe('off')
  })
})
