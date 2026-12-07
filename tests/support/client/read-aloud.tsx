import { expect } from 'vitest'
import { page } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider, usePlayer } from '~/client/features/player/PlayerProvider'
import type { ReadAloudParts } from '~/client/features/player/player'
import type { VoiceStore } from '~/client/features/read-aloud/piper/voice-store'
import type { Speaker, SpeakHandlers, SpeakProblem } from '~/client/features/read-aloud/speaker'
import type { VoiceLike } from '~/client/features/read-aloud/voices'
import type { ChapterBook } from '~/shared/content/schema'
import type { KeyVoicesState } from '~/shared/read-aloud/cloud'
import { type SpeechBook, speechChapter } from '~/shared/read-aloud/speech-text'
import { mountAt, type TestRouteContext } from './router'
import { type FakeDownload, fakeVoiceStore } from './voice-store'

/** A voice the device has, as `speechSynthesis.getVoices()` lists it. */
export const deviceVoice = (name: string, lang = 'en-US', extra: Partial<VoiceLike> = {}): VoiceLike => ({
  name,
  lang,
  voiceURI: name,
  localService: true,
  default: false,
  ...extra,
})

/** A short book to read aloud: two chapters of a few sentences. */
export const ESSAYS: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    { id: 'c1', slug: 'history', title: 'History', pages: ['<p>One mind. Two minds.</p>', '<p>Three.</p>'] },
    { id: 'c2', slug: 'self-reliance', title: 'Self-Reliance', pages: ['<p>Trust thyself.</p>'] },
  ],
}

const ESSAYS_BOOK: SpeechBook = {
  slug: 'essays',
  title: 'Essays',
  author: 'Ralph Waldo Emerson',
  href: '/library/emerson/essays',
  coverUrl: '/covers/essays.svg',
  cover: { background: ['#000000', '#111111'], ink: '#ffffff', motif: 'arch' },
  image: null,
  language: 'en',
  chapterTitles: ['History', 'Self-Reliance'],
}

/** The speech parts the player is handed in place of the browser's, and what they were asked to do. */
export interface FakeSpeech {
  parts: ReadAloudParts
  /** The texts spoken so far, in order, by any voice. */
  said: string[]
  /** The name of the voice the last text was spoken in, or null for the browser's default. */
  lastVoice: () => string | null
  /** The speed the last text was spoken at. */
  lastRate: () => number | null
  /** Ends the utterance being spoken, as a speaker does when it has said it. */
  finish: () => void
  /** Fails the utterance being spoken with `problem`, as a speaker does when its voice can't say it. */
  fail: (problem: SpeakProblem) => void
  /** The Folio voice downloads started, in order. */
  downloads: FakeDownload[]
  voiceStore: VoiceStore
}

interface Speaking {
  handlers: SpeakHandlers | null
  voice: string | null
  rate: number | null
}

function fakeSpeaker(said: string[], speaking: Speaking): Speaker {
  return {
    speak: (text, options, handlers) => {
      said.push(text)
      speaking.handlers = handlers
      speaking.voice = options.voice?.name ?? null
      speaking.rate = options.rate
    },
    stop: () => {
      speaking.handlers = null
    },
    prime: () => {},
    close: () => {},
  }
}

/**
 * Speech for read aloud without a real voice: the device's voices are `voices`, the book is `ESSAYS`, with `folio` the
 * Folio voice can be downloaded, as where Piper runs, and with `keys` the reader's OpenAI and endpoint voices are
 * listed, as when signed in. Nothing is heard: each speaker only records what it was asked to say, and an utterance
 * ends when the test calls `finish`.
 */
export function fakeSpeech({
  voices = [],
  folio = false,
  downloaded = [],
  keys,
}: {
  voices?: VoiceLike[]
  folio?: boolean
  downloaded?: string[]
  keys?: KeyVoicesState
} = {}): FakeSpeech {
  const said: string[] = []
  const speaking: Speaking = { handlers: null, voice: null, rate: null }
  const speaker = fakeSpeaker(said, speaking)
  const localSpeaker = fakeSpeaker(said, speaking)
  const cloudSpeaker = fakeSpeaker(said, speaking)
  const { voiceStore, downloads } = fakeVoiceStore(downloaded)
  const loadVoices = async () => voices
  const parts: ReadAloudParts = {
    controller: {
      speaker,
      loadVoices,
      fetchChapter: async (_book, index) => {
        const chapter = speechChapter(ESSAYS, index)
        return chapter ? { ok: true, data: { book: ESSAYS_BOOK, chapter } } : { ok: false, reason: 'not-found' }
      },
      locale: 'en-US',
      ...(folio ? { localSpeaker, voiceStore } : {}),
      ...(keys ? { cloudSpeaker, loadKeyVoices: async () => keys } : {}),
    },
    aside: {
      speaker,
      ...(folio ? { localSpeaker } : {}),
      loadVoices,
      downloaded: () => voiceStore.downloaded(),
      locale: 'en-US',
    },
    dispose: () => {},
  }
  return {
    parts,
    said,
    lastVoice: () => speaking.voice,
    lastRate: () => speaking.rate,
    finish: () => {
      const handlers = speaking.handlers
      speaking.handlers = null
      handlers?.onEnd()
    },
    fail: (problem) => {
      const handlers = speaking.handlers
      speaking.handlers = null
      handlers?.onError(problem)
    },
    downloads,
    voiceStore,
  }
}

/** What the reader presses in the book to start reading it aloud from its first page. */
function StartReading() {
  const { readAloud } = usePlayer()
  return (
    <button
      type="button"
      onClick={() => readAloud.start('essays', { kind: 'page', chapter: 0, position: { chapter: 'history', page: 1 } })}
    >
      Read aloud
    </button>
  )
}

/** The read-aloud dock, or its sheet when opened, as the app puts them on every page, at `at`, with `context` as the root's. */
export function mountReadAloud(at = '/library/emerson/essays', context: TestRouteContext = {}) {
  return mountAt(
    at,
    <ToastProvider>
      <PlayerProvider>
        <StartReading />
        <PlayerDock />
      </PlayerProvider>
    </ToastProvider>,
    context,
  )
}

export const readAloudDock = page.getByRole('region', { name: 'Read aloud' })
export const readAloudSheet = page.getByRole('dialog', { name: 'Now playing' })

/** Starts reading the book aloud, and waits for the dock to show it playing. */
export async function startReading() {
  await page.getByRole('button', { name: 'Read aloud', exact: true }).click()
  await expect.element(readAloudDock).toBeVisible()
  await expect.element(readAloudDock.getByRole('button', { name: 'Pause' })).toBeVisible()
}

/** Starts reading aloud and opens the sheet from the dock's summary of the book. */
export async function openSheet() {
  await startReading()
  await readAloudDock.getByRole('button', { name: /^Open player: / }).click()
  await expect.element(readAloudSheet).toBeVisible()
}
