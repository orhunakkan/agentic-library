import { describe, expect, it } from 'vitest'
import {
  bookmarkKind,
  bookmarkPlay,
  momentOf,
  narratedSentenceOf,
  nowPlaying,
  partsOf,
  sentenceOf,
} from '~/client/features/player/now-playing'
import type { TransportState } from '~/client/features/player/transport'
import type { ReadAloudState } from '~/client/features/read-aloud/controller'
import { repoSpeechKey } from '~/client/features/read-aloud/repo-speech'
import type { ClipPassage, OverlayClip } from '~/shared/audiobooks/overlay'
import type { PlayerBook, PlayerEpisode } from '~/shared/content/book-page'
import { MAX_PASSAGE } from '~/shared/highlights/limits'
import type { SpeechBook } from '~/shared/read-aloud/speech-text'

const book: PlayerBook = {
  slug: 'time-machine',
  title: 'The Time Machine',
  author: 'H. G. Wells',
  href: '/library/wells/time-machine',
  coverUrl: '/covers/time-machine.jpg',
  cover: {} as PlayerBook['cover'],
  image: null,
}
const speechBook: SpeechBook = { ...book, slug: 'emerson', language: 'en', chapterTitles: ['History', 'Self'] }
const episodes: PlayerEpisode[] = [
  {
    id: 'e1',
    number: 1,
    title: 'The Coming',
    durationMs: 8 * 60_000,
    audioUrl: '/a/1.mp3',
    startMs: 0,
    pageHref: null,
  },
  {
    id: 'e2',
    number: 2,
    title: 'The Going',
    durationMs: 75 * 60_000,
    audioUrl: '/a/2.mp3',
    startMs: 0,
    pageHref: null,
  },
]

const idleAudio: TransportState = {
  book: null,
  episodes: [],
  current: null,
  playing: false,
  positionMs: 0,
  durationMs: 0,
  speed: 1,
  hasPrev: false,
  hasNext: false,
}
const audio: TransportState = { ...idleAudio, book, episodes, current: episodes[1] ?? null, positionMs: 12_345_678 }

const idleVoice = {
  book: null,
  chapter: null,
  page: null,
  utterance: null,
  status: 'paused',
} as unknown as ReadAloudState
const page = { index: 1, href: '/read/emerson/self/2', label: 'Ch. 2 · p. 2', position: { chapter: 'self', page: 2 } }
const voice = {
  ...idleVoice,
  book: speechBook,
  chapter: { index: 1, slug: 'self', title: 'Self', number: 2, chapterCount: 2 },
  page,
  utterance: { start: 140, end: 154, text: 'Trust thyself.' },
  status: 'playing',
  engine: 'local',
} as ReadAloudState

describe('nowPlaying', () => {
  it('is the audiobook first, then read aloud, then nothing', () => {
    expect(nowPlaying(audio, voice)).toMatchObject({ source: 'audiobook', book, episode: episodes[1], playing: false })
    expect(nowPlaying(idleAudio, voice)).toMatchObject({
      source: 'read-aloud',
      book: speechBook,
      engine: 'local',
      playing: true,
    })
    expect(nowPlaying(idleAudio, idleVoice)).toEqual({ source: null })
  })

  it('says read aloud is not playing unless its status is', () => {
    expect(nowPlaying(idleAudio, { ...voice, status: 'loading' } as ReadAloudState)).toMatchObject({ playing: false })
  })
})

describe('momentOf', () => {
  it("is read aloud's sentence", () => {
    expect(momentOf(nowPlaying(idleAudio, voice))).toEqual({
      request: { book: 'emerson', kind: 'voice', position: { chapter: 'self', page: 2 }, offset: 140 },
      view: {
        kind: 'voice',
        opening: '',
        place: {
          chapterIndex: 1,
          chapterTitle: 'Self',
          chapter: 'self',
          page: 2,
          pageHref: '/read/emerson/self/2',
          label: 'Ch. 2 · p. 2',
          position: 0,
          start: 140,
        },
      },
      label: 'Ch. 2 · p. 2',
    })
  })

  it("is offset 0 of the page while the chapter's title is said, and a printed page by its number", () => {
    const printed = { ...voice, utterance: null, page: { ...page, label: 'p. 112', position: { printedPage: 112 } } }
    const moment = momentOf(nowPlaying(idleAudio, printed as ReadAloudState))
    expect(moment?.request).toEqual({ book: 'emerson', kind: 'voice', position: { printedPage: 112 }, offset: 0 })
    expect(moment?.view).toMatchObject({ place: { chapter: null, page: 112, start: 0 } })
  })

  it("is the audiobook's episode at the whole second", () => {
    expect(momentOf(nowPlaying(audio, idleVoice))).toEqual({
      request: { book: 'time-machine', kind: 'episode', episode: 'e2', positionMs: 12_345_000 },
      view: {
        kind: 'episode',
        positionMs: 12_345_000,
        episode: { id: 'e2', number: 2, title: 'The Going', durationMs: 75 * 60_000 },
      },
      label: '3:25:45',
    })
  })

  it('is nothing before read aloud is at a page, or with nothing playing', () => {
    expect(momentOf(nowPlaying(idleAudio, { ...voice, page: null } as ReadAloudState))).toBeNull()
    expect(momentOf({ source: null })).toBeNull()
  })
})

describe('sentenceOf', () => {
  it("is read aloud's sentence as a highlight on its page", () => {
    expect(sentenceOf(nowPlaying(idleAudio, voice))).toEqual({
      book: 'emerson',
      position: { chapter: 'self', page: 2 },
      start: 140,
      end: 154,
      text: 'Trust thyself.',
      place: {
        chapterIndex: 1,
        chapterTitle: 'Self',
        chapter: 'self',
        page: 2,
        pageHref: '/read/emerson/self/2',
        label: 'Ch. 2 · p. 2',
        position: 1,
        start: 140,
        end: 154,
      },
    })
  })

  it("is nothing while the chapter's title is said, or before read aloud is at a page", () => {
    expect(sentenceOf(nowPlaying(idleAudio, { ...voice, utterance: null } as ReadAloudState))).toBeNull()
    expect(sentenceOf(nowPlaying(idleAudio, { ...voice, page: null } as ReadAloudState))).toBeNull()
    expect(sentenceOf(nowPlaying(idleAudio, { ...voice, chapter: null } as ReadAloudState))).toBeNull()
  })

  it('is nothing for a repository file, an audiobook, or with nothing playing', () => {
    const repo = { ...voice, book: { ...speechBook, slug: repoSpeechKey('r1', 'README.md') } } as ReadAloudState
    expect(sentenceOf(nowPlaying(idleAudio, repo))).toBeNull()
    expect(sentenceOf(nowPlaying(audio, idleVoice))).toBeNull()
    expect(sentenceOf({ source: null })).toBeNull()
  })

  it('is nothing for a sentence of only spaces, or one longer than a highlight may be', () => {
    const blank = { ...voice, utterance: { start: 140, end: 143, text: ' \n ' } } as ReadAloudState
    expect(sentenceOf(nowPlaying(idleAudio, blank))).toBeNull()
    const long = { ...voice, utterance: { start: 0, end: MAX_PASSAGE + 1, text: 'é'.repeat(MAX_PASSAGE + 1) } }
    expect(sentenceOf(nowPlaying(idleAudio, long as ReadAloudState))).toBeNull()
    const longest = { ...voice, utterance: { start: 0, end: MAX_PASSAGE, text: '😀'.repeat(MAX_PASSAGE) } }
    expect(sentenceOf(nowPlaying(idleAudio, longest as ReadAloudState))?.text).toHaveLength(2 * MAX_PASSAGE)
  })
})

describe('narratedSentenceOf', () => {
  const passage: ClipPassage = {
    chapter: 'two',
    page: 2,
    chapterIndex: 1,
    chapterTitle: 'Two',
    label: 'Ch. 2 · p. 2',
    pageIndex: 4,
    text: 'The harbour was quiet.',
  }
  const clip: OverlayClip = {
    episode: '1',
    fromMs: 0,
    toMs: 2000,
    pageHref: '/read/waves/two/2',
    start: 11,
    end: 33,
    passage,
  }
  const saying = (text: string): OverlayClip => ({ ...clip, passage: { ...passage, text } })

  it('is the narrated sentence as a highlight of the ebook, with the page’s own text', () => {
    expect(narratedSentenceOf(clip, 'waves')).toEqual({
      book: 'waves',
      position: { chapter: 'two', page: 2 },
      start: 11,
      end: 33,
      text: 'The harbour was quiet.',
      place: {
        chapterIndex: 1,
        chapterTitle: 'Two',
        chapter: 'two',
        page: 2,
        pageHref: '/read/waves/two/2',
        label: 'Ch. 2 · p. 2',
        position: 4,
        start: 11,
        end: 33,
      },
    })
  })

  it('is a printed page’s in an ebook without chapters', () => {
    const printed = { ...clip, passage: { ...passage, chapter: null, page: 112 } }
    expect(narratedSentenceOf(printed, 'waves')).toMatchObject({
      position: { printedPage: 112 },
      place: { chapter: null, page: 112 },
    })
  })

  it('is nothing without the page’s text, for only spaces, or for more than a highlight may hold', () => {
    const { passage: _, ...bare } = clip
    expect(narratedSentenceOf(bare, 'waves')).toBeNull()
    expect(narratedSentenceOf(saying(' \n '), 'waves')).toBeNull()
    expect(narratedSentenceOf(saying('😀'.repeat(MAX_PASSAGE + 1)), 'waves')).toBeNull()
    expect(narratedSentenceOf(saying('😀'.repeat(MAX_PASSAGE)), 'waves')).not.toBeNull()
  })
})

describe('partsOf', () => {
  it("is read aloud's chapters, the current one checked", () => {
    expect(partsOf(nowPlaying(idleAudio, voice))).toEqual({
      items: [
        { value: '0', label: '1. History' },
        { value: '1', label: '2. Self' },
      ],
      current: '1',
    })
    expect(partsOf(nowPlaying(idleAudio, { ...voice, chapter: null } as ReadAloudState)).current).toBeNull()
  })

  it("is the audiobook's episodes with their lengths", () => {
    expect(partsOf(nowPlaying(audio, idleVoice))).toEqual({
      items: [
        { value: 'e1', label: '1. The Coming · 8 min' },
        { value: 'e2', label: '2. The Going · 1 hr 15 min' },
      ],
      current: 'e2',
    })
  })

  it('is nothing with nothing playing', () => {
    expect(partsOf({ source: null })).toEqual({ items: [], current: null })
  })
})

describe('bookmarks', () => {
  const speechNow = nowPlaying(idleAudio, voice)
  const audioNow = nowPlaying(audio, idleVoice)
  const place = {
    chapterIndex: 1,
    chapterTitle: 'Self',
    chapter: 'self',
    page: 2,
    pageHref: '/read/emerson/self/2',
    label: 'Ch. 2 · p. 2',
    position: 5,
    start: 140,
  }
  const voiceMark = {
    kind: 'voice',
    id: 'v',
    status: 'ok',
    opening: 'Trust',
    place,
    note: null,
    createdAt: '',
  } as const
  const episodeMark = { kind: 'episode', id: 'p', status: 'ok', positionMs: 60_000, note: null, createdAt: '' } as const
  const ep = { id: 'e1', number: 1, title: 'The Coming', durationMs: 8 * 60_000 }

  it('shows the kind that is playing', () => {
    expect(bookmarkKind(speechNow)).toBe('voice')
    expect(bookmarkKind(audioNow)).toBe('episode')
    expect(bookmarkKind({ source: null })).toBeNull()
  })

  it('plays a read-aloud bookmark from its sentence, and a printed page by its number', () => {
    expect(bookmarkPlay(speechNow, voiceMark)).toEqual({
      source: 'read-aloud',
      book: 'emerson',
      at: { kind: 'offset', chapter: 1, position: { chapter: 'self', page: 2 }, offset: 140 },
    })
    const printed = { ...voiceMark, place: { ...place, chapter: null, page: 112 } }
    expect(bookmarkPlay(speechNow, printed)).toMatchObject({ at: { position: { printedPage: 112 } } })
  })

  it('plays an episode bookmark from its time', () => {
    expect(bookmarkPlay(audioNow, { ...episodeMark, episode: ep })).toEqual({
      source: 'audiobook',
      episodeId: 'e1',
      positionMs: 60_000,
    })
  })

  it('plays nothing found nowhere, or of the other source', () => {
    expect(bookmarkPlay(speechNow, { ...voiceMark, place: null })).toBeNull()
    expect(bookmarkPlay(audioNow, { ...episodeMark, episode: null })).toBeNull()
    expect(bookmarkPlay(audioNow, voiceMark)).toBeNull()
    expect(bookmarkPlay(speechNow, { ...episodeMark, episode: ep })).toBeNull()
  })
})
