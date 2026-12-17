import type { Aside, AsideHandlers } from '~/client/features/read-aloud/aside'
import { answerSpeech, createSpeechFeed, type SpeechFeed } from './answer-speech'
import type { Cue } from './cue'
import { readerSpeech } from './echo'
import type { OpenedMicrophone } from './microphone'
import { CONVERSATION_SILENCE_MS, type Mode, type Recognition, type Session } from './recognition'
import {
  elevenLabsNoteSeen,
  interruptByTalking,
  markElevenLabsNoteSeen,
  onlineAgreed,
  setInterruptByTalking,
  setOnlineAgreed,
  setSpeakAnswers,
  speakAnswers,
} from './voice-prefs'
import {
  type Effect,
  type EndReason,
  IDLE,
  MAX_QUESTIONS,
  statusOf,
  step,
  type VoiceEvent,
  type VoiceTurn,
} from './voice-turn'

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
  /** "Interrupt by talking": a conversation on the device keeps the microphone open while it answers. */
  interrupt: boolean
  /** Whether the microphone is open: a recognition is running, or a conversation holds a live track. */
  micOpen: boolean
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
  /** Opens the microphone for a conversation to interrupt by talking with. Called with nothing. */
  openMicrophone: () => Promise<OpenedMicrophone>
  onState: (state: VoiceState) => void
}

export type AnswerOutcome = 'done' | 'failed' | 'stopped'

export interface VoiceSession {
  setBook: (lang: string, privateBook: boolean) => void
  press: () => void
  /** Starts a conversation: the microphone opens again after each spoken answer. Call it inside a press. */
  converse: () => void
  end: (reason: Exclude<EndReason, 'consent'>) => void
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
  setInterrupt: (on: boolean) => void
  state: () => VoiceState
}

/** What a conversation holds from its first press to its end. */
interface Conversation {
  /** Plays on the book that its first press paused. */
  carryOn: () => boolean
  cue: Cue
  letSleep: () => void
  /** The microphone every listen uses, while interrupting by talking. */
  track: MediaStreamTrack | null
  /** The microphone couldn't be opened for a reason that isn't the reader's, so this conversation goes on without. */
  withoutTrack: boolean
}

/** How many times a standby recognition the browser ended starts again in one answer. */
const STANDBY_RESTARTS = 3

const live = (track: MediaStreamTrack | null | undefined): track is MediaStreamTrack => track?.readyState === 'live'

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
    interrupt: interruptByTalking(storage),
    micOpen: false,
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
  /** The recognition listening over an answer for the reader to talk, until it hears them. */
  let standby: Session | null = null
  /** What Folio has said of the answer so far, to tell its own voice from the reader's. */
  let said: string[] = []
  let restarts = 0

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
    onSay: (text) => said.push(text),
  }

  const refreshMic = () => {
    const open = session !== null || standby !== null || live(conversation?.track)
    if (open !== state.micOpen) emit({ micOpen: open })
  }

  const stopTrack = () => {
    conversation?.track?.stop()
    if (conversation) conversation.track = null
  }

  const dropStandby = () => {
    standby?.abort()
    standby = null
  }

  const closeConversation = () => {
    const closing = conversation
    dropStandby()
    stopTrack()
    conversation = null
    closing?.cue.close()
    closing?.letSleep()
    refreshMic()
  }

  /** Puts away how the last conversation ended, and one that is still waiting to start. */
  const forget = () => {
    if (!state.turn.talking) closeConversation()
    if (state.ended) emit({ ended: null })
  }

  /** A recognition is over: the track it listened to goes too when "Interrupt by talking" was turned off meanwhile. */
  const listened = () => {
    session = null
    if (!state.interrupt) stopTrack()
  }

  const listen = (local: boolean, giveUpAfterMs?: number, track?: MediaStreamTrack) => {
    session =
      recognition?.listen(lang, {
        local,
        giveUpAfterMs,
        track,
        onInterim: (text) => dispatch({ type: 'interim', text }),
        onFinal: (text) => {
          listened()
          dispatch({ type: 'final', text })
        },
        onError: (code) => {
          listened()
          dispatch({ type: 'recognition-error', code })
        },
        onAborted: () => {
          listened()
          dispatch({ type: 'recognition-error', code: 'aborted' })
        },
      }) ?? null
    refreshMic()
  }

  /** The conversation's live track, opened when it has none, or why there is none. */
  const trackFor = async (mine: Conversation): Promise<OpenedMicrophone> => {
    if (live(mine.track)) return { track: mine.track }
    const opened = await deps.openMicrophone()
    if (!('track' in opened)) return opened
    if (conversation !== mine || !state.interrupt) opened.track.stop()
    else mine.track = opened.track
    refreshMic()
    return opened
  }

  /**
   * Opens the microphone for a conversation's question: the tone, then a recognition, on the conversation's track when
   * it interrupts by talking. Nothing opens when the conversation ended or opened the microphone again meanwhile.
   */
  const listenAfterCue = async (local: boolean) => {
    const opening = ++openings
    const mine = conversation
    const still = () =>
      opening === openings && conversation === mine && state.turn.talking && state.turn.phase === 'listening'
    let track: MediaStreamTrack | undefined
    if (mine && local && state.interrupt && !mine.withoutTrack) {
      const opened = await trackFor(mine)
      if (!still()) return
      if ('track' in opened) track = opened.track
      else if (opened.problem === 'failed') mine.withoutTrack = true
      else return dispatch({ type: 'recognition-error', code: opened.problem })
    }
    await mine?.cue.play()
    if (still()) listen(local, CONVERSATION_SILENCE_MS, track)
  }

  /** Listens over an answer for the reader, on the conversation's track, while one is open and the answer isn't the last. */
  const wantsStandby = () => {
    const { phase, talking, asked, local } = state.turn
    return (
      phase === 'speaking' && talking && local && asked < MAX_QUESTIONS && state.interrupt && live(conversation?.track)
    )
  }

  const startStandby = (track: MediaStreamTrack) => {
    if (!recognition) return
    let taken = false
    let heard = ''
    const speech = (text: string) => readerSpeech(text, said.join(' '), lang)
    /**
     * A standby the browser ended, or that failed, is dropped without a word, and starts again a few times. After that
     * the microphone closes, so nothing says talking interrupts; the next question opens it again.
     */
    const lost = () => {
      if (standby !== mine) return
      standby = null
      if (restarts++ < STANDBY_RESTARTS) syncStandby()
      else stopTrack()
      refreshMic()
    }
    const mine: Session = recognition.listen(lang, {
      local: true,
      track,
      standby: true,
      onInterim: (text) => {
        if (taken) {
          heard = speech(text) ?? heard
          dispatch({ type: 'interim', text: heard })
          return
        }
        const words = speech(text)
        if (!words || standby !== mine) return
        taken = true
        heard = words
        standby = null
        session = mine
        mine.take()
        dispatch({ type: 'reader-spoke', text: words })
      },
      onFinal: (text) => {
        if (!taken) return lost()
        listened()
        dispatch({ type: 'final', text: speech(text) ?? heard })
      },
      onError: (code) => {
        if (!taken) return lost()
        listened()
        dispatch({ type: 'recognition-error', code })
      },
      onAborted: () => {
        if (!taken) return lost()
        listened()
        dispatch({ type: 'recognition-error', code: 'aborted' })
      },
    })
    standby = mine
  }

  function syncStandby() {
    const track = conversation?.track
    if (wantsStandby() && live(track)) {
      if (!standby) startStandby(track)
    } else dropStandby()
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
        /** Nothing can interrupt the last question's answer, so the microphone closes now. */
        if (state.turn.talking && state.turn.asked >= MAX_QUESTIONS) stopTrack()
        deps.send(effect.text, state.turn.talking)
        return
      case 'say':
        said = []
        restarts = 0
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
    syncStandby()
    refreshMic()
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
    const starting: Conversation = {
      carryOn: aside().hush(),
      cue: deps.cue(),
      /** Asked for inside the press, as a browser may refuse a wake lock outside one. */
      letSleep: deps.keepAwake(),
      track: null,
      withoutTrack: false,
    }
    conversation = starting
    withMode(recognition, (mode) => {
      if (conversation !== starting) return
      dispatch({ type: 'converse', mode, consented: onlineAgreed(storage) })
      if (!state.turn.talking) closeConversation()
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
      if (!agreed && !state.turn.local && statusOf(state.turn)) dispatch({ type: 'end', reason: 'consent' })
    },
    setSpeak: (on) => {
      setSpeakAnswers(storage, on)
      emit({ speak: on })
    },
    setInterrupt: (on) => {
      setInterruptByTalking(storage, on)
      emit({ interrupt: on })
      if (on) return
      dropStandby()
      /** A question being heard on the track finishes on it first. */
      if (!session) stopTrack()
      refreshMic()
    },
    state: () => state,
  }
}
