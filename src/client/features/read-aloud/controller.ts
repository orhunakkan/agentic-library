import type { Arbiter } from '~/client/features/player/arbitration'
import { playedSpeed } from '~/client/features/player/speed'
import { isPrivateBookSlug } from '~/shared/content/book-slug'
import { type PagePosition, samePosition } from '~/shared/content/position'
import {
  type KeyVoicesState,
  primarySubtag,
  type SpeechProvider,
  type SpeechVoicesState,
} from '~/shared/read-aloud/cloud'
import type { FolioVoice } from '~/shared/read-aloud/folio-voices'
import { type CompiledReplacements, compileReplacements } from '~/shared/read-aloud/replacements'
import { chapterIntro } from '~/shared/read-aloud/sentences'
import type { SpeechBook, SpeechChapter, SpeechChapterData } from '~/shared/read-aloud/speech-text'
import { CLOUD_VOICE_PREFIX } from './cloud-speaker'
import {
  atFraction,
  atOffset,
  type Cursor,
  first,
  fraction,
  minutesLeft,
  next,
  onLastPage,
  type Plan,
  planChapter,
  prev,
  utteranceAt,
} from './cursor'
import { isMemorySpeechKey } from './memory-speech'
import type { DownloadNotice } from './messages'
import { createFolioDownloads, type DownloadFinished, type LocalState, NO_LOCAL } from './piper/folio-downloads'
import type { VoiceStore } from './piper/voice-store'
import {
  finishPosition,
  forgetVoice,
  readPosition,
  readReplacements,
  readSpeed,
  rememberVoice,
  type SavedPosition,
  voiceChoiceKey,
  writePosition,
  writeReplacements,
  writeSpeed,
} from './position-store'
import {
  type CloudProblemCode,
  type LocalProblemCode,
  type Speaker,
  type SpeakOptions,
  type SpeakProblem,
  type SpeakRef,
  speakersFor,
  type Utterance,
} from './speaker'
import {
  folioVoiceLike,
  isCloudVoice,
  isLocalVoice,
  keyVoiceLikes,
  pickVoice,
  rankCloudVoices,
  resolveVoice,
  type VoiceLike,
} from './voices'

export type FetchResult = { ok: true; data: SpeechChapterData } | { ok: false; reason: 'not-found' | 'failed' }

export type Problem =
  /** `language` is the book's language tag, which the message names in the page's language. */
  | { kind: 'no-voice'; language: string }
  | { kind: 'unavailable' }
  | { kind: 'load-failed' }
  | { kind: 'voice-failed' }
  | { kind: 'end-of-book' }
  | { kind: 'cloud'; code: CloudProblemCode; provider: SpeechProvider; retryAt?: number }
  | { kind: 'local'; code: LocalProblemCode }
  | { kind: 'blocked' }
  | { kind: 'hidden' }

export type CloudVoices = 'off' | 'loading' | 'failed' | 'permission' | 'no-key' | VoiceLike[]

export type Status = 'loading' | 'playing' | 'paused' | 'ended' | 'error'

export interface ReadAloudState {
  book: SpeechBook | null
  chapter: Pick<SpeechChapter, 'index' | 'slug' | 'title' | 'number' | 'chapterCount'> | null
  page: { index: number; href: string; label: string; position: PagePosition } | null
  /**
   * The sentence being spoken, or the one paused on: its span in the page's text and the page's own words for it,
   * which can differ from what the voice says for code, formulas and note markers.
   */
  utterance: { start: number; end: number; text: string } | null
  status: Status
  following: boolean
  rate: number
  voice: VoiceLike | null
  voices: VoiceLike[]
  cloudVoices: CloudVoices
  cloudModel: string | null
  /** OpenAI's voices on the reader's key and their endpoint's, empty until they load or when they can't. */
  keyVoices: VoiceLike[]
  engine: 'device' | 'cloud' | 'local'
  local: LocalState
  problem: Problem | null
  fraction: number
  minutesLeft: number
}

export type StartAt =
  | { kind: 'saved' }
  | { kind: 'page'; chapter: number; position: PagePosition }
  | { kind: 'offset'; chapter: number; position: PagePosition; offset: number }

export interface ControllerDeps {
  speaker: Speaker
  cloudSpeaker?: Speaker
  localSpeaker?: Speaker
  voiceStore?: VoiceStore
  onNotice?: (notice: DownloadNotice) => void
  loadCloudVoices?: (book: string) => Promise<SpeechVoicesState>
  loadKeyVoices?: (book: string) => Promise<KeyVoicesState>
  loadVoices: () => Promise<VoiceLike[]>
  fetchChapter: (book: string, chapter: number) => Promise<FetchResult>
  storage: Storage | null
  onState: (state: ReadAloudState) => void
  /** Read aloud reports to the arbiter, and asks it whether to stop at a chapter's end. */
  arbiter: Pick<Arbiter, 'beforeReadAloud' | 'playing' | 'closed' | 'partEnded' | 'readAloudSlept'>
  locale?: string
  now?: () => number
  onSaved?: (book: string, saved: Omit<SavedPosition, 'v'> | null) => void
}

export interface ReadAloud {
  start: (book: string, at: StartAt) => void
  toggle: () => void
  pause: () => void
  nextSentence: () => void
  prevSentence: () => void
  nextChapter: () => void
  prevChapter: () => void
  toChapter: (index: number) => void
  seekFraction: (f: number) => void
  setRate: (rate: number) => void
  setVoice: (voiceURI: string) => void
  useDeviceVoice: () => void
  retryCloudVoices: () => void
  downloadLocal: (id: string) => void
  cancelDownload: () => void
  removeLocal: () => void
  dismissOffer: () => void
  noteSlow: () => void
  setFollowing: (following: boolean) => void
  stopAfterSentence: () => void
  retry: () => void
  close: () => void
  state: () => ReadAloudState
}

export const SAVE_EVERY_MS = 5000
export const MAX_FAILURES = 3
/** How many utterances read aloud tells a speaker about ahead of the one it is saying. */
export const LOOK_AHEAD = 2

const sameCursor = (a: Cursor | null, b: Cursor | null) =>
  a !== null && b !== null && a.pageIndex === b.pageIndex && a.utteranceIndex === b.utteranceIndex

const hasNextChapter = (chapter: Pick<SpeechChapter, 'index' | 'chapterCount'>) =>
  chapter.index + 1 < chapter.chapterCount

export const closedState = (rate: number): ReadAloudState => ({
  book: null,
  chapter: null,
  page: null,
  utterance: null,
  status: 'paused',
  following: true,
  rate,
  voice: null,
  voices: [],
  cloudVoices: 'off',
  cloudModel: null,
  keyVoices: [],
  engine: 'device',
  local: NO_LOCAL,
  problem: null,
  fraction: 0,
  minutesLeft: 0,
})

const cloudVoicesOf = (answer: SpeechVoicesState, lang: string): CloudVoices => {
  switch (answer.state) {
    case 'ready':
      return rankCloudVoices(answer.voices, lang)
    case 'signed_out':
      return 'off'
    case 'no_key':
      return 'no-key'
    case 'permission':
      return 'permission'
    default:
      return 'failed'
  }
}

const engineOf = (voice: VoiceLike | null): ReadAloudState['engine'] => {
  if (isCloudVoice(voice)) return 'cloud'
  if (isLocalVoice(voice)) return 'local'
  return 'device'
}

const chapterSummary = (chapter: SpeechChapter): NonNullable<ReadAloudState['chapter']> => ({
  index: chapter.index,
  slug: chapter.slug,
  title: chapter.title,
  number: chapter.number,
  chapterCount: chapter.chapterCount,
})

const progressFor = (
  chapter: SpeechChapter,
  plan: Plan,
  cursor: Cursor,
  intro: boolean,
  rate: number,
  engine: ReadAloudState['engine'],
): Pick<ReadAloudState, 'page' | 'utterance' | 'fraction' | 'minutesLeft'> => {
  const page = chapter.pages[cursor.pageIndex]
  const utterance = intro ? null : utteranceAt(plan, cursor)
  return {
    page: page ? { index: cursor.pageIndex, href: page.href, label: page.label, position: page.position } : null,
    utterance:
      utterance && page
        ? { start: utterance.start, end: utterance.end, text: page.text.slice(utterance.start, utterance.end) }
        : null,
    fraction: fraction(plan, cursor),
    minutesLeft: minutesLeft(plan, cursor, playedSpeed(rate, engine)),
  }
}

const startTarget = (
  pages: SpeechChapter['pages'],
  chapter: number,
  position: PagePosition | null,
  saved: SavedPosition | null,
  at: StartAt,
): { at: 'start' | { pageIndex: number; offset: number }; play: boolean; noIntro: boolean } => {
  const pageIndex = position ? pages.findIndex((p) => samePosition(p.position, position)) : -1
  const page = pages[pageIndex]
  const savedHere =
    saved !== null && saved.chapter === chapter && page !== undefined && samePosition(saved.position, page.position)
  const resume = savedHere ? saved.offset : 0
  const offset = at.kind === 'offset' ? at.offset : resume
  return {
    at: page ? { pageIndex, offset } : 'start',
    play: true,
    noIntro: at.kind === 'offset',
  }
}

const downloadNoticeOf = ({ outcome, bytes }: DownloadFinished): DownloadNotice | null => {
  if (outcome === 'ok') return { kind: 'ready' }
  if (outcome === 'failed') return { kind: 'failed' }
  if (outcome === 'no_room') return { kind: 'no_room', bytes }
  return null
}

/**
 * A list of voices for one book at a time, asked for once and shared. An answer that isn't `ready` is forgotten, so the
 * next call asks again; a load that throws answers `failed`.
 */
function listPerBook<T extends { state: string }>(failed: T) {
  let list: { book: string; answer: Promise<T> } | null = null
  return {
    get: (book: string, load: (book: string) => Promise<T>): Promise<T> => {
      if (list?.book !== book) {
        const entry = { book, answer: load(book).catch(() => failed) }
        list = entry
        void entry.answer.then((a) => {
          if (a.state !== 'ready' && list === entry) list = null
        })
      }
      return list.answer
    },
    forget: () => {
      list = null
    },
  }
}

interface LoadedChapter {
  data: SpeechChapterData
  plan: Plan
  replacements: CompiledReplacements | null
}

function refAt(slug: string | null, current: LoadedChapter | null, at: Cursor, asIntro: boolean): SpeakRef | null {
  if (!slug || !current) return null
  const chapter = current.data.chapter.index
  if (asIntro) return { book: slug, chapter, intro: true }
  const utterance = utteranceAt(current.plan, at)
  const page = current.data.chapter.pages[at.pageIndex]
  return utterance && page
    ? { book: slug, chapter, position: page.position, start: utterance.start, end: utterance.end }
    : null
}

/** What follows the current utterance, up to the next chapter's intro, whose text isn't loaded yet. */
function upcomingUtterances(
  slug: string | null,
  current: LoadedChapter | null,
  cursor: Cursor | null,
  intro: boolean,
): Utterance[] {
  if (!current || !cursor || !slug) return []
  const list: Utterance[] = []
  let at: Cursor | null = intro ? cursor : next(current.plan, cursor)
  while (at && list.length < LOOK_AHEAD) {
    const utterance = utteranceAt(current.plan, at)
    const ref = refAt(slug, current, at, false)
    if (utterance && ref) list.push({ text: utterance.say, ref })
    at = next(current.plan, at)
  }
  const chapter = current.data.chapter
  if (!at && list.length < LOOK_AHEAD && hasNextChapter(chapter))
    list.push({ ref: { book: slug, chapter: chapter.index + 1, intro: true } })
  return list
}

function availableVoices(state: ReadAloudState): VoiceLike[] {
  const cloud = Array.isArray(state.cloudVoices) ? state.cloudVoices : []
  const local = state.local.voices.filter((voice) => voice.state === 'ready').map((voice) => voice.voice)
  return [...local, ...state.voices, ...cloud, ...state.keyVoices]
}

function createChapterCache(fetchChapter: ControllerDeps['fetchChapter'], storage: Storage | null) {
  let chapters = new Map<number, Promise<FetchResult>>()
  return {
    get: (book: string | null, index: number): Promise<FetchResult> => {
      if (!book) return Promise.resolve({ ok: false, reason: 'failed' })
      let found = chapters.get(index)
      if (!found) {
        found = fetchChapter(book, index).catch((): FetchResult => ({ ok: false, reason: 'failed' }))
        chapters.set(index, found)
        void found.then((result) => {
          if (!result.ok && chapters.get(index) === found) chapters.delete(index)
          if (result.ok && result.data.replacements) writeReplacements(storage, result.data.replacements)
        })
      }
      return found
    },
    clear: () => {
      chapters = new Map()
    },
  }
}

function rememberLocalChoice(storage: Storage | null, lang: string, voiceURI: string): void {
  const base = primarySubtag(lang)
  rememberVoice(storage, voiceChoiceKey(base, false), voiceURI)
  rememberVoice(storage, voiceChoiceKey(base, true), voiceURI)
}

function forgetLocalChoices(
  storage: Storage | null,
  activeKey: string | null,
  language: string,
  voices: readonly FolioVoice[],
): void {
  const base = primarySubtag(language)
  for (const voice of voices) {
    const uri = folioVoiceLike(voice).voiceURI
    if (activeKey) forgetVoice(storage, activeKey, uri)
    forgetVoice(storage, voiceChoiceKey(base, false), uri)
    forgetVoice(storage, voiceChoiceKey(base, true), uri)
  }
}

export function createReadAloud(deps: ControllerDeps): ReadAloud {
  const now = deps.now ?? Date.now
  const closed = () => closedState(readSpeed(deps.storage))
  let state = closed()
  const cloudLists = listPerBook<SpeechVoicesState>({ state: 'unavailable' })
  const keyLists = listPerBook<KeyVoicesState>({ state: 'unavailable' })
  const chapters = createChapterCache(deps.fetchChapter, deps.storage)
  let session = 0
  let slug: string | null = null
  let current: LoadedChapter | null = null
  let cursor: Cursor | null = null
  let intro = false
  let failures = 0
  let lastSave = 0
  let stopAfter = false
  let retryAction: (() => void) | null = null

  const publish = () => {
    deps.onState(state)
    deps.arbiter.playing('read-aloud', state.status === 'playing')
  }

  const emit = (patch: Partial<ReadAloudState> = {}) => {
    state = { ...state, ...patch }
    if (current && cursor) {
      state = {
        ...state,
        ...progressFor(current.data.chapter, current.plan, cursor, intro, state.rate, state.engine),
      }
    }
    publish()
  }

  const save = () => {
    if (!slug || !current || !cursor || isMemorySpeechKey(slug)) return
    const utterance = utteranceAt(current.plan, cursor)
    const page = current.data.chapter.pages[cursor.pageIndex]
    if (!utterance || !page) return
    lastSave = now()
    const saved = {
      chapter: current.data.chapter.index,
      position: page.position,
      offset: utterance.start,
      at: lastSave,
    }
    writePosition(deps.storage, slug, saved)
    deps.onSaved?.(slug, saved)
  }

  const getChapter = (index: number) => chapters.get(slug, index)

  const { all: speakers, speakerFor } = speakersFor({
    device: deps.speaker,
    cloud: deps.cloudSpeaker,
    folio: deps.localSpeaker,
  })
  const speaker = () => speakerFor(state.voice)
  const stopSpeaking = () => {
    for (const each of speakers) each.stop()
  }

  const localFor = (lang: string): LocalState => folio?.local(lang) ?? NO_LOCAL

  const folio = deps.voiceStore
    ? createFolioDownloads({
        voiceStore: deps.voiceStore,
        storage: deps.storage,
        locale: deps.locale,
        onChange: () => {
          if (state.book) emit({ local: localFor(state.book.language) })
        },
      })
    : null

  const downloadedVoices = async (): Promise<FolioVoice[]> => (folio ? folio.refresh() : [])

  const refreshLocal = async (mine: number) => {
    const lang = state.book?.language
    if (!lang || !folio) return
    await folio.refresh()
    if (mine !== session || state.book?.language !== lang) return
    emit({ local: localFor(lang) })
  }

  const options = (): SpeakOptions => {
    const ref = cursor ? refAt(slug, current, cursor, intro) : null
    return {
      lang: state.voice?.lang ?? state.book?.language ?? 'en',
      rate: playedSpeed(state.rate, state.engine),
      voice: state.voice,
      ahead: upcomingUtterances(slug, current, cursor, intro),
      ...(ref ? { ref } : {}),
      model: state.cloudModel,
    }
  }

  const pause = (patch: Partial<ReadAloudState> = {}) => {
    stopSpeaking()
    save()
    emit({ status: 'paused', ...patch })
  }

  const choiceKey = () =>
    state.book ? voiceChoiceKey(primarySubtag(state.book.language), isPrivateBookSlug(state.book.slug)) : null

  /** Primes every speaker inside the press that starts a book, since its voice is resolved only after. */
  const primeBeforeVoice = () => {
    for (const each of speakers) each.prime()
  }

  const forgetActiveVoice = () => {
    const key = choiceKey()
    if (key && state.voice) forgetVoice(deps.storage, key, state.voice.voiceURI)
  }

  const recordFailure = (onContinue: () => void) => {
    failures++
    if (failures >= MAX_FAILURES) {
      failures = 0
      pause({ problem: { kind: 'voice-failed' } })
      return
    }
    onContinue()
  }

  const handleSpeakProblem = (mine: number, problem: SpeakProblem, onFailed: () => void) => {
    if (mine !== session) return
    switch (problem.kind) {
      case 'not-found':
        close({ kind: 'unavailable' })
        return
      case 'blocked':
      case 'hidden':
        failures = 0
        pause({ problem })
        return
      case 'local':
        failures = 0
        pause({ problem })
        if (problem.code === 'local_missing') void refreshLocal(mine)
        return
      case 'cloud': {
        const { code, provider, retryAt } = problem
        if (code === 'voice_gone') forgetActiveVoice()
        failures = 0
        pause({ problem: { kind: 'cloud', code, provider, ...(retryAt ? { retryAt: retryAt.getTime() } : {}) } })
        return
      }
      case 'failed':
        recordFailure(onFailed)
    }
  }

  const speakIntro = (
    active: Speaker,
    mine: number,
    chapter: SpeechChapter,
    replacements: CompiledReplacements | null,
  ) => {
    emit({ status: 'playing', problem: null })
    active.speak(chapterIntro(chapter, replacements), options(), {
      onEnd: () => {
        if (mine !== session) return
        failures = 0
        intro = false
        if (stopAfter) return finishForSleep()
        speakNow()
      },
      onError: (problem) => {
        if (mine !== session) return
        if (problem.kind === 'failed') intro = false
        handleSpeakProblem(mine, problem, () => {
          if (stopAfter) finishForSleep()
          else speakNow()
        })
      },
    })
  }

  const speakNow = () => {
    if (!current || !cursor) return
    const mine = session
    const chapter = current.data.chapter
    if (onLastPage(current.plan, cursor) && hasNextChapter(chapter)) void getChapter(chapter.index + 1)
    const active = speaker()
    for (const each of speakers) if (each !== active) each.stop()
    if (intro) return speakIntro(active, mine, chapter, current.replacements)
    const utterance = utteranceAt(current.plan, cursor)
    if (!utterance) return
    emit({ status: 'playing', problem: null })
    if (now() - lastSave >= SAVE_EVERY_MS) save()
    active.speak(utterance.say, options(), {
      onEnd: () => {
        if (mine !== session) return
        failures = 0
        advance()
      },
      onError: (problem) => handleSpeakProblem(mine, problem, advance),
    })
  }

  const finishForSleep = () => {
    stopAfter = false
    pause()
    deps.arbiter.readAloudSlept()
  }

  const advance = () => {
    if (!current || !cursor) return
    if (stopAfter) return finishForSleep()
    const following = next(current.plan, cursor)
    if (following) {
      cursor = following
      speakNow()
      return
    }
    const chapter = current.data.chapter
    if (!hasNextChapter(chapter)) {
      stopSpeaking()
      if (slug && !isMemorySpeechKey(slug)) {
        finishPosition(deps.storage, slug, now())
        deps.onSaved?.(slug, null)
      }
      emit({ status: 'ended', problem: { kind: 'end-of-book' } })
      return
    }
    void goToChapter(chapter.index + 1, { at: 'start', play: deps.arbiter.partEnded() !== 'stop' })
  }

  const goToChapter = async (
    index: number,
    to: { at: 'start' | { pageIndex: number; offset: number }; play: boolean; noIntro?: boolean },
  ) => {
    const mine = session
    stopSpeaking()
    emit({ status: 'loading', problem: null })
    const fetched = await getChapter(index)
    if (mine !== session) return
    if (!fetched.ok) {
      if (fetched.reason === 'not-found') {
        close({ kind: 'unavailable' })
        return
      }
      retryAction = () => void goToChapter(index, to)
      emit({ status: 'error', problem: { kind: 'load-failed' } })
      return
    }
    const { book, chapter } = fetched.data
    const replacements = compileReplacements(fetched.data.replacements ?? readReplacements(deps.storage))
    const plan = planChapter(chapter, book.language, replacements)
    current = { data: fetched.data, plan, replacements }
    const start = first(plan)
    cursor = to.at === 'start' ? start : (atOffset(plan, to.at.pageIndex, to.at.offset) ?? start)
    if (!cursor) {
      if (index + 1 < chapter.chapterCount) return goToChapter(index + 1, to)
      emit({ status: 'ended', problem: { kind: 'end-of-book' } })
      return
    }
    /** A repository file or a daily review has no chapter to announce: it starts at its first sentence. */
    intro = !to.noIntro && !isMemorySpeechKey(slug ?? '') && sameCursor(cursor, start)
    emit({
      book,
      chapter: chapterSummary(chapter),
    })
    if (to.play) speakNow()
    else {
      save()
      emit({ status: 'paused' })
    }
  }

  const close = (problem: Problem | null = null) => {
    const wasOpen = slug !== null
    save()
    for (const each of speakers) {
      each.stop()
      each.close()
    }
    cloudLists.forget()
    keyLists.forget()
    session++
    slug = null
    chapters.clear()
    current = null
    cursor = null
    intro = false
    stopAfter = false
    retryAction = null
    failures = 0
    state = { ...closed(), rate: state.rate, problem }
    publish()
    if (wasOpen) deps.arbiter.closed()
  }

  const cloudVoicesFor = (book: string): Promise<SpeechVoicesState> => {
    /** A repository file or a daily review has no cloud voices: cloud speech reads its text from the server, which has none for it. */
    if (!deps.cloudSpeaker || !deps.loadCloudVoices || isMemorySpeechKey(book))
      return Promise.resolve({ state: 'signed_out' })
    return cloudLists.get(book, deps.loadCloudVoices)
  }

  const showCloudVoices = (mine: number, answer: SpeechVoicesState, lang: string) => {
    if (mine !== session) return
    state = {
      ...state,
      cloudVoices: cloudVoicesOf(answer, lang),
      cloudModel: answer.state === 'ready' ? answer.model : state.cloudModel,
    }
  }

  const keyVoicesFor = (book: string): Promise<KeyVoicesState> => {
    /** As for ElevenLabs: these voices read the server's copy, which a repository file or a daily review hasn't. */
    if (!deps.cloudSpeaker || !deps.loadKeyVoices || isMemorySpeechKey(book))
      return Promise.resolve({ state: 'signed_out' })
    return keyLists.get(book, deps.loadKeyVoices)
  }

  const showKeyVoices = (mine: number, answer: KeyVoicesState, lang: string) => {
    if (mine === session) state = { ...state, keyVoices: keyVoiceLikes(answer, lang) }
  }

  /** Shows a voice list once it arrives, if the reader is still in the same session. */
  const showVoicesLater = <T>(mine: number, answer: Promise<T>, apply: (loaded: T) => void) => {
    void answer.then((loaded) => {
      if (mine !== session) return
      apply(loaded)
      emit()
    })
  }

  const resolveStartVoice = async (
    mine: number,
    book: string,
    language: string,
    voices: VoiceLike[],
    downloaded: FolioVoice[],
    cloud: Promise<SpeechVoicesState>,
    keys: Promise<KeyVoicesState>,
  ): Promise<boolean> => {
    const resolved = resolveVoice({
      voices,
      downloaded: deps.localSpeaker ? downloaded : [],
      lang: language,
      privateBook: isPrivateBookSlug(book),
      locale: deps.locale,
      storage: deps.storage,
    })
    if (voices.length > 0 && resolved.device.length === 0 && resolved.folio.length === 0) {
      close({ kind: 'no-voice', language })
      return false
    }
    const { cloudChoice } = resolved
    let voice = resolved.voice
    const showCloud = (loaded: SpeechVoicesState) => showCloudVoices(mine, loaded, language)
    const showKeys = (loaded: KeyVoicesState) => showKeyVoices(mine, loaded, language)
    if (cloudChoice && deps.cloudSpeaker && cloudChoice.startsWith(CLOUD_VOICE_PREFIX)) {
      const answer = await cloud
      if (mine !== session) return false
      showCloud(answer)
      showVoicesLater(mine, keys, showKeys)
      const list = state.cloudVoices
      voice = (Array.isArray(list) ? list.find((item) => item.voiceURI === cloudChoice) : undefined) ?? voice
    } else if (cloudChoice && deps.cloudSpeaker) {
      const answer = await keys
      if (mine !== session) return false
      showKeys(answer)
      showVoicesLater(mine, cloud, showCloud)
      voice = state.keyVoices.find((item) => item.voiceURI === cloudChoice) ?? voice
    } else {
      showVoicesLater(mine, cloud, showCloud)
      showVoicesLater(mine, keys, showKeys)
    }
    state = {
      ...state,
      voices: resolved.device,
      voice,
      engine: engineOf(voice),
      local: localFor(language),
    }
    return true
  }

  const start = (book: string, at: StartAt) => {
    deps.arbiter.beforeReadAloud()
    const same =
      slug === book
        ? {
            book: state.book,
            chapter: state.chapter,
            cloudVoices: state.cloudVoices,
            cloudModel: state.cloudModel,
            keyVoices: state.keyVoices,
          }
        : {}
    if (slug !== book) chapters.clear()
    primeBeforeVoice()
    stopSpeaking()
    session++
    const mine = session
    slug = book
    current = null
    cursor = null
    failures = 0
    stopAfter = false
    retryAction = null
    lastSave = Number.NEGATIVE_INFINITY
    const loading =
      deps.cloudSpeaker && deps.loadCloudVoices && !isMemorySpeechKey(book) ? ({ cloudVoices: 'loading' } as const) : {}
    state = { ...closed(), ...loading, ...same, rate: state.rate, following: true, status: 'loading' }
    publish()
    const saved = readPosition(deps.storage, book)
    const chapter = at.kind === 'saved' ? (saved?.chapter ?? 0) : at.chapter
    const position = at.kind === 'saved' ? (saved?.position ?? null) : at.position
    const cloud = cloudVoicesFor(book)
    const keys = keyVoicesFor(book)
    void (async () => {
      const [voices, fetched, downloaded] = await Promise.all([
        deps.loadVoices(),
        getChapter(chapter),
        downloadedVoices(),
      ])
      if (mine !== session) return
      if (!fetched.ok) {
        close(fetched.reason === 'not-found' ? { kind: 'unavailable' } : { kind: 'load-failed' })
        return
      }
      const ready = await resolveStartVoice(mine, book, fetched.data.book.language, voices, downloaded, cloud, keys)
      if (!ready || mine !== session) return
      if (downloaded.length > 0) void deps.voiceStore?.ensureEngine().catch(() => {})
      await goToChapter(chapter, startTarget(fetched.data.chapter.pages, chapter, position, saved, at))
    })()
  }

  const restartIfPlaying = () => {
    if (state.status === 'playing') speakNow()
    else emit()
  }

  const moveTo = (to: Cursor | null) => {
    if (!to) return
    cursor = to
    intro = false
    if (state.status === 'playing') speakNow()
    else {
      save()
      emit()
    }
  }

  const toggle = () => {
    if (!slug || state.status === 'loading') return
    if (state.status === 'playing') {
      pause()
      return
    }
    if (state.problem?.kind === 'load-failed') {
      retryAction?.()
      return
    }
    if (state.status === 'ended') {
      void goToChapter(0, { at: 'start', play: true })
      return
    }
    failures = 0
    speaker().prime()
    speakNow()
  }

  const setVoice = (voiceURI: string) => {
    const voice = availableVoices(state).find((item) => item.voiceURI === voiceURI)
    const key = choiceKey()
    if (!voice || !key) return
    rememberVoice(deps.storage, key, voiceURI)
    speakerFor(voice).prime()
    state = { ...state, voice, engine: engineOf(voice) }
    const kind = state.problem?.kind
    if (kind === 'cloud' || kind === 'local' || kind === 'blocked' || kind === 'hidden')
      state = { ...state, problem: null }
    restartIfPlaying()
  }

  const downloadLocal = (id: string) => {
    const language = state.book?.language
    if (!folio || !language) return
    void folio.download(id, language).then((finished) => {
      if (!finished) return
      const { voice, outcome } = finished
      const like = folioVoiceLike(voice)
      const lang = state.book?.language
      if (outcome === 'ok') rememberLocalChoice(deps.storage, lang ?? voice.lang, like.voiceURI)
      const local = lang ? localFor(lang) : null
      if (local?.voices.some((item) => item.id === voice.id)) {
        const patch: Partial<ReadAloudState> = { local }
        if (outcome === 'ok' && deps.localSpeaker) {
          patch.voice = like
          patch.engine = 'local'
        }
        if (outcome === 'ok' && state.problem?.kind === 'local') patch.problem = null
        emit(patch)
      }
      const notice = downloadNoticeOf(finished)
      if (notice) deps.onNotice?.(notice)
    })
  }

  const removeLocal = () => {
    const language = state.book?.language
    if (!folio || !language) return
    const mine = session
    void folio.remove(language).then((voices) => {
      forgetLocalChoices(deps.storage, choiceKey(), language, voices)
      if (mine !== session) return
      const wasLocal = isLocalVoice(state.voice)
      state = { ...state, local: localFor(language) }
      if (wasLocal) {
        const voice = pickVoice(state.voices, undefined)
        state = {
          ...state,
          voice,
          engine: 'device',
          problem: state.problem?.kind === 'local' ? null : state.problem,
        }
        restartIfPlaying()
      } else emit()
    })
  }

  return {
    start,
    toggle,
    pause: () => {
      if (state.status === 'playing') pause()
    },
    nextSentence: () => {
      if (!current || !cursor) return
      if (intro) {
        intro = false
        restartIfPlaying()
        return
      }
      const to = next(current.plan, cursor)
      const chapter = current.data.chapter
      if (to) moveTo(to)
      else if (hasNextChapter(chapter))
        void goToChapter(chapter.index + 1, { at: 'start', play: state.status === 'playing' })
    },
    prevSentence: () => {
      if (!current || !cursor) return
      const to = prev(current.plan, cursor)
      if (to) moveTo(to)
      else restartIfPlaying()
    },
    nextChapter: () => {
      const chapter = current?.data.chapter
      if (chapter && hasNextChapter(chapter)) void goToChapter(chapter.index + 1, { at: 'start', play: true })
    },
    prevChapter: () => {
      const chapter = current?.data.chapter
      if (chapter && chapter.index > 0) void goToChapter(chapter.index - 1, { at: 'start', play: true })
    },
    toChapter: (index) => {
      const chapter = current?.data.chapter
      if (!chapter || !Number.isFinite(index)) return
      const to = Math.max(0, Math.min(chapter.chapterCount - 1, Math.trunc(index)))
      void goToChapter(to, { at: 'start', play: true })
    },
    seekFraction: (f) => {
      if (current) moveTo(atFraction(current.plan, f))
    },
    setRate: (rate) => {
      writeSpeed(deps.storage, rate)
      state = { ...state, rate }
      restartIfPlaying()
    },
    setVoice,
    useDeviceVoice: () => {
      const voice = pickVoice(state.voices, undefined)
      state = { ...state, voice, engine: 'device', problem: null }
      failures = 0
      if (current && cursor) speakNow()
      else emit()
    },
    retryCloudVoices: () => {
      const book = slug
      const language = state.book?.language
      if (!book || !language || (state.cloudVoices !== 'failed' && state.cloudVoices !== 'permission')) return
      const mine = session
      emit({ cloudVoices: 'loading' })
      showVoicesLater(mine, cloudVoicesFor(book), (loaded) => showCloudVoices(mine, loaded, language))
    },
    downloadLocal,
    cancelDownload: () => folio?.cancel(),
    removeLocal,
    dismissOffer: () => folio?.dismissOffer(),
    noteSlow: () => folio?.noteSlow(),
    setFollowing: (following) => {
      if (state.following !== following) emit({ following })
    },
    stopAfterSentence: () => {
      if (state.status === 'playing') stopAfter = true
    },
    retry: () => retryAction?.(),
    close: () => close(),
    state: () => state,
  }
}
