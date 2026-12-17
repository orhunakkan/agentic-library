import type { Aside, AsideHandlers } from '~/client/features/read-aloud/aside'
import { answerSpeech, createSpeechFeed, type SpeechFeed } from './answer-speech'
import type { Cue } from './cue'
import { CONVERSATION_SILENCE_MS, type Mode, type Recognition, type Session } from './recognition'
import {
  elevenLabsNoteSeen,
  markElevenLabsNoteSeen,
  onlineAgreed,
  setOnlineAgreed,
  setSpeakAnswers,
  speakAnswers,
} from './voice-prefs'
import { type Effect, IDLE, statusOf, step, type VoiceEvent, type VoiceTurn } from './voice-turn'

/** How the last conversation ended, with the book playing on, or after as many questions as one may ask. */
export type ConversationEnd = 'ended' | 'carried-on' | 'limit'

export interface VoiceState {
  turn: VoiceTurn
  mode: Mode | null
  online: boolean
  consented: boolean
  speak: boolean
  elevenLabsNote: boolean
  /** Until the next press, question or reset. An error says itself why a conversation ended, so it leaves this null. */
  ended: ConversationEnd | null
}

export interface VoiceSessionDeps {
  recognition: Recognition | null
  aside: () => Aside
  storage: Storage | null
  /** Asks the question, saying whether it is part of a conversation. */
  send: (text: string, conversation: boolean) => void
  stopAnswer: () => void
  busy: () => boolean
  /** Makes the tone a conversation opens the microphone with, inside the press that starts it. Called with nothing. */
  cue: () => Cue
  /** Keeps the screen on, and answers how to let it go. Called with nothing. */
  keepAwake: () => () => void
  onState: (state: VoiceState) => void
}

export type AnswerOutcome = 'done' | 'failed' | 'stopped'

export interface VoiceSession {
  setBook: (lang: string, privateBook: boolean) => void
  press: () => void
  /** Starts a conversation: the microphone opens again after each spoken answer. Call it inside a press. */
  converse: () => void
  end: (reason: 'reader' | 'hidden' | 'book') => void
  probe: () => void
  dispatch: (event: VoiceEvent) => void
  download: () => void
  useOnline: () => void
  notNow: () => void
  consent: () => void
  decline: () => void
  cancel: () => void
  stopSpeaking: () => void
  typedSend: () => void
  answer: (text: string | null, outcome: AnswerOutcome, stored: string | null) => void
  listen: (index: number, text: string) => void
  reset: () => void
  setConsented: (agreed: boolean) => void
  setSpeak: (on: boolean) => void
  state: () => VoiceState
}

/** What a conversation holds from its first press to its end. */
interface Conversation {
  /** Plays on the book that its first press paused. */
  carryOn: () => boolean
  cue: Cue
  letSleep: (() => void) | null
}

export function createVoiceSession(deps: VoiceSessionDeps): VoiceSession {
  const { recognition, storage, aside } = deps
  let state: VoiceState = {
    turn: IDLE,
    mode: null,
    online: false,
    consented: onlineAgreed(storage),
    speak: speakAnswers(storage),
    elevenLabsNote: false,
    ended: null,
  }
  let lang = 'en'
  let privateBook = false
  let probed: string | null = null
  let session: Session | null = null
  /** The answer on its way to a spoken question; `aloud` when a conversation asked, whose answers are always said. */
  let answering: { feed: SpeechFeed; aloud: boolean } | null = null
  let conversation: Conversation | null = null
  /** Counts the conversation's openings of the microphone, so one whose tone outlives it opens nothing. */
  let openings = 0

  const emit = (patch: Partial<VoiceState>) => {
    state = { ...state, ...patch }
    deps.onState(state)
  }

  /** Hands what `promise` gives to `use`, unless the book's language changed while it was pending. */
  const ifLangUnchanged = <T>(promise: Promise<T>, use: (value: T) => void) => {
    const asked = lang
    void promise.then((value) => {
      if (asked === lang) use(value)
    })
  }

  const handlers: AsideHandlers = {
    onIdle: () => dispatch({ type: 'speech-idle' }),
    onFailed: () => dispatch({ type: 'speech-failed' }),
    onInterrupted: () => dispatch({ type: 'speech-interrupted' }),
  }

  const closeConversation = () => {
    const closing = conversation
    conversation = null
    closing?.cue.close()
    closing?.letSleep?.()
  }

  /** Puts away how the last conversation ended, and one that is still waiting to start. */
  const forget = () => {
    if (!state.turn.talking) closeConversation()
    if (state.ended) emit({ ended: null })
  }

  const listen = (local: boolean, giveUpAfterMs?: number) => {
    session =
      recognition?.listen(lang, {
        local,
        giveUpAfterMs,
        onInterim: (text) => dispatch({ type: 'interim', text }),
        onFinal: (text) => {
          session = null
          dispatch({ type: 'final', text })
        },
        onError: (code) => {
          session = null
          dispatch({ type: 'recognition-error', code })
        },
        onAborted: () => {
          session = null
          dispatch({ type: 'recognition-error', code: 'aborted' })
        },
      }) ?? null
  }

  /** Plays the tone, then listens, unless the conversation has ended or opened the microphone again meanwhile. */
  const listenAfterCue = async (local: boolean) => {
    const opening = ++openings
    await conversation?.cue.play()
    if (opening !== openings || !state.turn.talking || state.turn.phase !== 'listening') return
    listen(local, CONVERSATION_SILENCE_MS)
  }

  const say = (utterances: string[]) => {
    aside().say(utterances, { lang, privateBook }, handlers)
    if (elevenLabsNoteSeen(storage)) return
    ifLangUnchanged(aside().voiceFor(lang, privateBook), ({ skippedCloud }) => {
      if (!skippedCloud || elevenLabsNoteSeen(storage)) return
      markElevenLabsNoteSeen(storage)
      emit({ elevenLabsNote: true })
    })
  }

  const run = (effect: Effect) => {
    switch (effect.type) {
      case 'hush':
        aside().hush()
        return
      case 'listen':
        listen(effect.local)
        return
      case 'cue-listen':
        void listenAfterCue(effect.local)
        return
      case 'carry-on': {
        const carryOn = conversation?.carryOn
        /** The microphone and the tone are put away first, so the book has the speakers to itself. */
        closeConversation()
        const played = carryOn?.() ?? false
        emit({ ended: effect.limit ? 'limit' : played ? 'carried-on' : 'ended' })
        return
      }
      case 'ended':
        emit({ ended: 'ended' })
        return
      case 'stop-listening':
        /** During a conversation's tone there is nothing to stop yet, so the press ends it as silence does. */
        if (session) session.stop()
        else if (state.turn.talking) dispatch({ type: 'recognition-error', code: 'no-speech' })
        return
      case 'abort-listening':
        session?.abort()
        session = null
        return
      case 'install':
        if (!recognition) return
        ifLangUnchanged(recognition.install(lang), (ok) => {
          if (ok) emit({ mode: 'local' })
          dispatch({ type: 'installed', ok })
        })
        return
      case 'consented':
        setOnlineAgreed(storage, true)
        emit({ consented: true })
        return
      case 'send':
        if (deps.busy()) {
          dispatch({ type: 'answer-end', outcome: 'failed', utterances: [], speak: state.speak })
          return
        }
        answering = { feed: createSpeechFeed(lang), aloud: state.turn.talking }
        deps.send(effect.text, state.turn.talking)
        return
      case 'say':
        say(effect.utterances)
        return
      case 'append':
        aside().append(effect.utterances)
        return
      case 'stop-speaking':
        aside().stop()
        return
      case 'stop-answer':
        deps.stopAnswer()
        return
    }
  }

  function dispatch(event: VoiceEvent) {
    const { talking } = state.turn
    const next = step(state.turn, event)
    if (next.turn !== state.turn) emit({ turn: next.turn })
    for (const effect of next.effects) run(effect)
    if (talking && !state.turn.talking) closeConversation()
  }

  const probe = () => {
    if (!recognition || probed === lang) return
    probed = lang
    ifLangUnchanged(recognition.mode(lang), (mode) => emit({ mode }))
    ifLangUnchanged(recognition.online(lang), (online) => emit({ online }))
  }

  /** Calls `start` with how the browser recognises the book's language: at once when that is known. */
  const withMode = (known: Recognition, start: (mode: Mode) => void) => {
    if (state.mode) start(state.mode)
    else ifLangUnchanged(known.mode(lang), start)
  }

  const hideNote = () => {
    if (state.elevenLabsNote) emit({ elevenLabsNote: false })
  }

  const converse = () => {
    const { talking, phase } = state.turn
    if (!recognition || conversation || talking || phase === 'downloading') return
    forget()
    probe()
    hideNote()
    const starting: Conversation = { carryOn: aside().hush(), cue: deps.cue(), letSleep: null }
    conversation = starting
    withMode(recognition, (mode) => {
      if (conversation !== starting) return
      dispatch({ type: 'converse', mode, consented: onlineAgreed(storage) })
      if (state.turn.talking) starting.letSleep = deps.keepAwake()
      else closeConversation()
    })
  }

  const reset = () => {
    answering = null
    forget()
    hideNote()
    dispatch({ type: 'reset' })
  }

  return {
    setBook: (nextLang, nextPrivate) => {
      if (nextLang === lang && nextPrivate === privateBook) return
      reset()
      lang = nextLang
      privateBook = nextPrivate
      probed = null
      emit({ mode: null, online: false })
    },
    press: () => {
      if (!recognition) return
      forget()
      probe()
      hideNote()
      aside().hush()
      withMode(recognition, (mode) => dispatch({ type: 'press', mode, consented: onlineAgreed(storage) }))
    },
    converse,
    end: (reason) => dispatch({ type: 'end', reason }),
    probe,
    dispatch,
    download: () => dispatch({ type: 'download' }),
    useOnline: () => dispatch({ type: 'use-online', consented: onlineAgreed(storage) }),
    notNow: () => dispatch({ type: 'not-now' }),
    consent: () => dispatch({ type: 'consent' }),
    decline: () => dispatch({ type: 'decline' }),
    cancel: () => dispatch({ type: 'cancel' }),
    stopSpeaking: () => dispatch({ type: 'stop-speaking' }),
    typedSend: () => {
      forget()
      dispatch({ type: 'typed-send' })
    },
    answer: (text, outcome, stored) => {
      if (!answering) {
        if (text === null) return
        /** A prompt or a suggestion asks without telling the voice, which only sees another question's answer. */
        forget()
        if (state.turn.talking) dispatch({ type: 'typed-send' })
        return
      }
      const { feed, aloud } = answering
      const speak = aloud || state.speak
      if (text !== null) {
        dispatch({ type: 'answer-text', utterances: feed.push(text), speak })
        return
      }
      answering = null
      const rest = outcome === 'done' && stored !== null ? [...feed.push(stored), ...feed.end()] : []
      dispatch({ type: 'answer-end', outcome, utterances: rest, speak })
    },
    listen: (index, text) => {
      forget()
      const turn = state.turn
      if (turn.phase === 'speaking' && turn.listen === index) dispatch({ type: 'stop-speaking' })
      else dispatch({ type: 'listen-answer', index, utterances: answerSpeech(text, lang) })
    },
    reset,
    setConsented: (agreed) => {
      setOnlineAgreed(storage, agreed)
      emit({ consented: agreed })
      /** A conversation that listens online has nothing left to listen with. */
      if (!agreed && !state.turn.local && statusOf(state.turn)) dispatch({ type: 'end', reason: 'reader' })
    },
    setSpeak: (on) => {
      setSpeakAnswers(storage, on)
      emit({ speak: on })
    },
    state: () => state,
  }
}
