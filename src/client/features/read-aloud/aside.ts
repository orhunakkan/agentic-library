import { playedSpeed } from '~/client/features/player/speed'
import type { FolioVoice } from '~/shared/read-aloud/folio-voices'
import { type CompiledReplacements, compileReplacements, replaceSpoken } from '~/shared/read-aloud/replacements'
import { hasWord } from '~/shared/read-aloud/sentences'
import { LOOK_AHEAD, MAX_FAILURES } from './controller'
import { readReplacements, readSpeed } from './position-store'
import { type Speaker, speakersFor } from './speaker'
import { resolveVoice, type VoiceLike } from './voices'

export interface AsideDeps {
  speaker: Speaker
  localSpeaker?: Speaker
  loadVoices: () => Promise<VoiceLike[]>
  downloaded: () => Promise<readonly FolioVoice[]>
  storage: Storage | null
  locale?: string
  /** Pauses the book, and answers a function that plays it on when it was playing, and says whether it did. */
  pauseBook: () => () => boolean
}

export interface AsideVoice {
  voice: VoiceLike | null
  skippedCloud: boolean
}

export interface AsideHandlers {
  onIdle: () => void
  onFailed: () => void
  onInterrupted: () => void
  /** Called as each sentence starts, with the words the voice is given. */
  onSay?: (text: string) => void
}

export interface Aside {
  voiceFor: (lang: string, privateBook: boolean) => Promise<AsideVoice>
  /** Pauses the book and readies the speakers inside a press. Answers what `pauseBook` does. */
  hush: () => () => boolean
  say: (utterances: readonly string[], book: { lang: string; privateBook: boolean }, handlers: AsideHandlers) => void
  append: (utterances: readonly string[]) => void
  stop: () => void
  interrupt: () => void
  active: () => boolean
}

const NO_VOICE: AsideVoice = { voice: null, skippedCloud: false }

export function forwardAside(get: () => Aside | null): Aside {
  return {
    voiceFor: (lang, privateBook) => get()?.voiceFor(lang, privateBook) ?? Promise.resolve(NO_VOICE),
    hush: () => get()?.hush() ?? (() => false),
    say: (utterances, book, handlers) => get()?.say(utterances, book, handlers),
    append: (utterances) => get()?.append(utterances),
    stop: () => get()?.stop(),
    interrupt: () => get()?.interrupt(),
    active: () => get()?.active() ?? false,
  }
}

interface Run {
  queue: string[]
  /** The reader's pronunciation list, as this browser last had it. */
  replacements: CompiledReplacements | null
  at: number
  voice: AsideVoice | null
  lang: string
  speaking: boolean
  failures: number
  handlers: AsideHandlers
}

/** What is said of the sentences: each with the reader's replacements, unless they leave nothing to say. */
const spokenOf = (utterances: readonly string[], replacements: CompiledReplacements | null) =>
  replacements ? utterances.map((text) => replaceSpoken(text, replacements)).filter(hasWord) : utterances

export function createAside(deps: AsideDeps): Aside {
  let run: Run | null = null

  const voiceFor = async (lang: string, privateBook: boolean): Promise<AsideVoice> => {
    const [voices, downloaded] = await Promise.all([
      deps.loadVoices().catch((): VoiceLike[] => []),
      deps.localSpeaker ? deps.downloaded().catch((): FolioVoice[] => []) : Promise.resolve([]),
    ])
    const { voice, cloudChoice } = resolveVoice({
      voices,
      downloaded,
      lang,
      privateBook,
      locale: deps.locale,
      storage: deps.storage,
    })
    return { voice, skippedCloud: cloudChoice !== null }
  }

  const { all: speakers, speakerFor } = speakersFor({ device: deps.speaker, folio: deps.localSpeaker })

  const silence = () => {
    for (const speaker of speakers) speaker.stop()
  }

  const advance = (mine: Run) => {
    mine.speaking = false
    mine.at++
    next()
  }

  const next = () => {
    const mine = run
    if (!mine?.voice || mine.speaking) return
    const text = mine.queue[mine.at]
    if (text === undefined) {
      mine.handlers.onIdle()
      return
    }
    mine.speaking = true
    const { voice } = mine.voice
    mine.handlers.onSay?.(text)
    speakerFor(voice).speak(
      text,
      {
        lang: voice?.lang ?? mine.lang,
        rate: playedSpeed(readSpeed(deps.storage), voice?.engine ?? 'device'),
        voice,
        ahead: mine.queue.slice(mine.at + 1, mine.at + 1 + LOOK_AHEAD).map((upcoming) => ({ text: upcoming })),
      },
      {
        onEnd: () => {
          if (run !== mine) return
          mine.failures = 0
          advance(mine)
        },
        onError: () => {
          if (run !== mine) return
          mine.failures++
          if (mine.failures >= MAX_FAILURES) {
            run = null
            silence()
            mine.handlers.onFailed()
            return
          }
          advance(mine)
        },
      },
    )
  }

  const hush = () => {
    const carryOn = deps.pauseBook()
    for (const speaker of speakers) speaker.prime()
    return carryOn
  }

  const stop = () => {
    if (!run) return
    run = null
    silence()
  }

  return {
    voiceFor,
    hush,
    say: (utterances, book, handlers) => {
      stop()
      deps.pauseBook()
      const replacements = compileReplacements(readReplacements(deps.storage))
      const mine: Run = {
        queue: [...spokenOf(utterances, replacements)],
        replacements,
        at: 0,
        voice: null,
        lang: book.lang,
        speaking: false,
        failures: 0,
        handlers,
      }
      run = mine
      void voiceFor(book.lang, book.privateBook).then((voice) => {
        if (run !== mine) return
        mine.voice = voice
        next()
      })
    },
    append: (utterances) => {
      if (!run || utterances.length === 0) return
      run.queue.push(...spokenOf(utterances, run.replacements))
      next()
    },
    stop,
    interrupt: () => {
      const mine = run
      if (!mine) return
      run = null
      mine.handlers.onInterrupted()
    },
    active: () => run !== null,
  }
}
