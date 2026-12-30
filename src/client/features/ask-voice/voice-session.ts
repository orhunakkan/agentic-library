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

function conversationEndFor({ limit, played }: { limit: boolean; played: boolean }): ConversationEnd {
  if (limit) return 'limit'
  return played ? 'carried-on' : 'ended'
}

function initialVoiceState(storage: Storage | null): VoiceState {
  return {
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
}

interface StandbyControlDeps {
  recognition: Recognition | null
  lang: () => string
  state: () => VoiceState
  track: () => MediaStreamTrack | null | undefined
  dispatch: (event: VoiceEvent) => void
  onTakeOver: (takenSession: Session) => void
  onListened: (event: VoiceEvent) => void
  onGiveUpTrack: () => void
  onRefreshMic: () => void
}

/**
 * Owns the standby recognition that listens over an answer for the reader to barge in by speaking, handing the active
 * recognition back to `createMicControl` through `onTakeOver` once the reader's own words are heard.
 */
function createStandbyControl(deps: StandbyControlDeps) {
  /** The recognition listening over an answer for the reader to talk, until it hears them. */
  let standby: Session | null = null
  /** What Folio has said of the answer so far, to tell its own voice from the reader's. */
  let said: string[] = []
  let restarts = 0

  const drop = () => {
    standby?.abort()
    standby = null
  }

  /** Listens over an answer for the reader, on the conversation's track, while one is open and the answer isn't the last. */
  const wants = () => {
    const current = deps.state()
    const { phase, talking, asked, local } = current.turn
    return phase === 'speaking' && talking && local && asked < MAX_QUESTIONS && current.interrupt && live(deps.track())
  }

  const start = (track: MediaStreamTrack) => {
    if (!deps.recognition) return
    let taken = false
    let heard = ''
    const lang = deps.lang()
    const speech = (text: string) => readerSpeech(text, said.join(' '), lang)
    /**
     * A standby the browser ended, or that failed, is dropped without a word, and starts again a few times. After that
     * the microphone closes, so nothing says talking interrupts; the next question opens it again.
     */
    const lost = () => {
      if (standby !== mine) return
      standby = null
      if (restarts++ < STANDBY_RESTARTS) sync()
      else deps.onGiveUpTrack()
      deps.onRefreshMic()
    }
    const finishOrLose = (event: VoiceEvent) => {
      if (!taken) return lost()
      deps.onListened(event)
    }
    const mine: Session = deps.recognition.listen(lang, {
      local: true,
      track,
      standby: true,
      onInterim: (text) => {
        if (taken) {
          heard = speech(text) ?? heard
          deps.dispatch({ type: 'interim', text: heard })
          return
        }
        const words = speech(text)
        if (!words || standby !== mine) return
        taken = true
        heard = words
        standby = null
        deps.onTakeOver(mine)
        mine.take()
        deps.dispatch({ type: 'reader-spoke', text: words })
      },
      onFinal: (text) => finishOrLose({ type: 'final', text: speech(text) ?? heard }),
      onError: (code) => finishOrLose({ type: 'recognition-error', code }),
      onAborted: () => finishOrLose({ type: 'recognition-error', code: 'aborted' }),
    })
    standby = mine
  }

  function sync() {
    const track = deps.track()
    if (wants() && live(track)) {
      if (!standby) start(track)
    } else drop()
  }

  return {
    active: () => standby !== null,
    drop,
    sync,
    resetSpeech: () => {
      said = []
      restarts = 0
    },
    noteSaid: (text: string) => {
      said.push(text)
    },
  }
}

interface MicControlDeps {
  recognition: Recognition | null
  openMicrophone: () => Promise<OpenedMicrophone>
  lang: () => string
  state: () => VoiceState
  dispatch: (event: VoiceEvent) => void
  onMicOpen: (open: boolean) => void
}

/**
 * Owns the browser's microphone, active and standby recognitions, conversation cue and wake lock, and reports whether
 * the microphone is open. Kept separate from the state-machine and effect dispatch layer.
 */
function createMicControl(deps: MicControlDeps) {
  const { recognition } = deps
  let session: Session | null = null
  let conversation: Conversation | null = null
  /** Counts the conversation's openings of the microphone, so one whose tone outlives it opens nothing. */
  let openings = 0

  const refreshMic = () => {
    const open = session !== null || standby.active() || live(conversation?.track)
    if (open !== deps.state().micOpen) deps.onMicOpen(open)
  }

  const stopTrack = () => {
    conversation?.track?.stop()
    if (conversation) conversation.track = null
  }

  /**
   * A recognition is over, with `event`: the track it listened to goes too when "Interrupt by talking" was turned off
   * meanwhile.
   */
  const listened = (event: VoiceEvent) => {
    session = null
    if (!deps.state().interrupt) stopTrack()
    deps.dispatch(event)
  }

  const standby = createStandbyControl({
    recognition,
    lang: deps.lang,
    state: deps.state,
    track: () => conversation?.track,
    dispatch: deps.dispatch,
    onTakeOver: (takenSession) => {
      session = takenSession
    },
    onListened: listened,
    onGiveUpTrack: stopTrack,
    onRefreshMic: refreshMic,
  })

  const closeConversation = () => {
    const closing = conversation
    standby.drop()
    stopTrack()
    conversation = null
    closing?.cue.close()
    closing?.letSleep()
    refreshMic()
  }

  const listen = ({
    local,
    giveUpAfterMs,
    track,
  }: {
    local: boolean
    giveUpAfterMs?: number
    track?: MediaStreamTrack
  }) => {
    session =
      recognition?.listen(deps.lang(), {
        local,
        giveUpAfterMs,
        track,
        onInterim: (text) => deps.dispatch({ type: 'interim', text }),
        onFinal: (text) => listened({ type: 'final', text }),
        onError: (code) => listened({ type: 'recognition-error', code }),
        onAborted: () => listened({ type: 'recognition-error', code: 'aborted' }),
      }) ?? null
    refreshMic()
  }

  /** The conversation's live track, opened when it has none, or why there is none. */
  const trackFor = async (mine: Conversation): Promise<OpenedMicrophone> => {
    if (live(mine.track)) return { track: mine.track }
    const opened = await deps.openMicrophone()
    if (!('track' in opened)) return opened
    if (conversation !== mine || !deps.state().interrupt) opened.track.stop()
    else mine.track = opened.track
    refreshMic()
    return opened
  }

  const resolveConversationTrack = async (
    mine: Conversation,
    still: () => boolean,
  ): Promise<{ ok: true; track?: MediaStreamTrack } | { ok: false }> => {
    const opened = await trackFor(mine)
    if (!still()) return { ok: false }
    if ('track' in opened) return { ok: true, track: opened.track }
    if (opened.problem === 'failed') {
      mine.withoutTrack = true
      return { ok: true }
    }
    deps.dispatch({ type: 'recognition-error', code: opened.problem })
    return { ok: false }
  }

  /**
   * Opens the microphone for a conversation's question: the tone, then a recognition, on the conversation's track when
   * it interrupts by talking. Nothing opens when the conversation ended or opened the microphone again meanwhile.
   */
  const listenAfterCue = async (local: boolean) => {
    const opening = ++openings
    const mine = conversation
    const still = () => {
      const { turn } = deps.state()
      return opening === openings && conversation === mine && turn.talking && turn.phase === 'listening'
    }
    const resolved: { ok: true; track?: MediaStreamTrack } | { ok: false } =
      mine && local && deps.state().interrupt && !mine.withoutTrack
        ? await resolveConversationTrack(mine, still)
        : { ok: true }
    if (!resolved.ok) return
    await mine?.cue.play()
    if (still()) listen({ local, giveUpAfterMs: CONVERSATION_SILENCE_MS, track: resolved.track })
  }

  const carryOn = () => {
    const resume = conversation?.carryOn
    /** The microphone and the tone are put away first, so the book has the speakers to itself. */
    closeConversation()
    return resume?.() ?? false
  }

  return {
    listen,
    listenAfterCue,
    stopListening: () => {
      /** During a conversation's tone there is nothing to stop yet, so the press ends it as silence does. */
      if (session) session.stop()
      else if (deps.state().turn.talking) deps.dispatch({ type: 'recognition-error', code: 'no-speech' })
    },
    abortListening: () => {
      session?.abort()
      session = null
    },
    hasConversation: () => conversation !== null,
    beginConversation: (starting: Conversation) => {
      conversation = starting
      return () => conversation === starting
    },
    closeConversation,
    carryOn,
    stopTrack,
    disableInterrupt: () => {
      standby.drop()
      /** A question being heard on the track finishes on it first. */
      if (!session) stopTrack()
      refreshMic()
    },
    syncStandby: standby.sync,
    refreshMic,
    resetSpeech: standby.resetSpeech,
    noteSaid: standby.noteSaid,
  }
}

interface EffectRunnerDeps {
  recognition: Recognition | null
  aside: () => Aside
  storage: Storage | null
  busy: () => boolean
  send: (text: string, conversation: boolean) => void
  stopAnswer: () => void
  mic: ReturnType<typeof createMicControl>
  lang: () => string
  state: () => VoiceState
  emit: (patch: Partial<VoiceState>) => void
  dispatch: (event: VoiceEvent) => void
  ifLangUnchanged: <T>(promise: Promise<T>, use: (value: T) => void) => void
  say: (utterances: string[]) => void
  beginAnswering: () => void
}

function createEffectRunner(deps: EffectRunnerDeps) {
  return (effect: Effect): void => {
    switch (effect.type) {
      case 'hush':
        deps.aside().hush()
        return
      case 'listen':
        deps.mic.listen({ local: effect.local })
        return
      case 'cue-listen':
        void deps.mic.listenAfterCue(effect.local)
        return
      case 'carry-on': {
        const played = deps.mic.carryOn()
        deps.emit({ ended: conversationEndFor({ limit: effect.limit, played }) })
        return
      }
      case 'ended':
        deps.emit({ ended: 'ended' })
        return
      case 'stop-listening':
        deps.mic.stopListening()
        return
      case 'abort-listening':
        deps.mic.abortListening()
        return
      case 'install':
        if (!deps.recognition) return
        deps.ifLangUnchanged(deps.recognition.install(deps.lang()), (ok) => {
          if (ok) deps.emit({ mode: 'local' })
          deps.dispatch({ type: 'installed', ok })
        })
        return
      case 'consented':
        setOnlineAgreed(deps.storage, true)
        deps.emit({ consented: true })
        return
      case 'send': {
        const current = deps.state()
        if (deps.busy()) {
          deps.dispatch({ type: 'answer-end', outcome: 'failed', utterances: [], speak: current.speak })
          return
        }
        deps.beginAnswering()
        /** Nothing can interrupt the last question's answer, so the microphone closes now. */
        if (current.turn.talking && current.turn.asked >= MAX_QUESTIONS) deps.mic.stopTrack()
        deps.send(effect.text, current.turn.talking)
        return
      }
      case 'say':
        deps.mic.resetSpeech()
        deps.say(effect.utterances)
        return
      case 'append':
        deps.aside().append(effect.utterances)
        return
      case 'stop-speaking':
        deps.aside().stop()
        return
      case 'stop-answer':
        deps.stopAnswer()
        return
    }
  }
}

export function createVoiceSession(deps: VoiceSessionDeps): VoiceSession {
  const { recognition, storage, aside } = deps
  let state = initialVoiceState(storage)
  let lang = 'en'
  let privateBook = false
  let probed: string | null = null
  /** The answer on its way to a spoken question; `aloud` when a conversation asked, whose answers are always said. */
  let answering: { feed: SpeechFeed; aloud: boolean } | null = null

  const emit = (patch: Partial<VoiceState>) => {
    state = { ...state, ...patch }
    deps.onState(state)
  }

  const mic = createMicControl({
    recognition,
    openMicrophone: deps.openMicrophone,
    lang: () => lang,
    state: () => state,
    dispatch,
    onMicOpen: (micOpen) => emit({ micOpen }),
  })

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
    onSay: (text) => mic.noteSaid(text),
  }

  /** Puts away how the last conversation ended, and one that is still waiting to start. */
  const forget = () => {
    if (!state.turn.talking) mic.closeConversation()
    if (state.ended) emit({ ended: null })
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

  const run = createEffectRunner({
    recognition,
    aside,
    storage,
    busy: deps.busy,
    send: deps.send,
    stopAnswer: deps.stopAnswer,
    mic,
    lang: () => lang,
    state: () => state,
    emit,
    dispatch,
    ifLangUnchanged,
    say,
    beginAnswering: () => {
      answering = { feed: createSpeechFeed(lang), aloud: state.turn.talking }
    },
  })

  function dispatch(event: VoiceEvent) {
    const { talking } = state.turn
    const next = step(state.turn, event)
    if (next.turn !== state.turn) emit({ turn: next.turn })
    for (const effect of next.effects) run(effect)
    if (talking && !state.turn.talking) mic.closeConversation()
    mic.syncStandby()
    mic.refreshMic()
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

  const prepareStart = () => {
    forget()
    probe()
    hideNote()
  }

  const press = () => {
    if (!recognition) return
    prepareStart()
    aside().hush()
    withMode(recognition, (mode) => dispatch({ type: 'press', mode, consented: onlineAgreed(storage) }))
  }

  const converse = () => {
    const { talking, phase } = state.turn
    if (!recognition || mic.hasConversation() || talking || phase === 'downloading') return
    prepareStart()
    const isCurrent = mic.beginConversation({
      carryOn: aside().hush(),
      cue: deps.cue(),
      /** Asked for inside the press, as a browser may refuse a wake lock outside one. */
      letSleep: deps.keepAwake(),
      track: null,
      withoutTrack: false,
    })
    withMode(recognition, (mode) => {
      if (!isCurrent()) return
      dispatch({ type: 'converse', mode, consented: onlineAgreed(storage) })
      if (!state.turn.talking) mic.closeConversation()
    })
  }

  const answer = (text: string | null, outcome: AnswerOutcome, stored: string | null) => {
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
  }

  const listen = (index: number, text: string) => {
    forget()
    const turn = state.turn
    if (turn.phase === 'speaking' && turn.listen === index) dispatch({ type: 'stop-speaking' })
    else dispatch({ type: 'listen-answer', index, utterances: answerSpeech(text, lang) })
  }

  const reset = () => {
    answering = null
    forget()
    hideNote()
    dispatch({ type: 'reset' })
  }

  const setBook = (nextLang: string, nextPrivate: boolean) => {
    if (nextLang === lang && nextPrivate === privateBook) return
    reset()
    lang = nextLang
    privateBook = nextPrivate
    probed = null
    emit({ mode: null, online: false })
  }

  const setConsented = (agreed: boolean) => {
    setOnlineAgreed(storage, agreed)
    emit({ consented: agreed })
    /** A conversation that listens online has nothing left to listen with. */
    if (!agreed && !state.turn.local && statusOf(state.turn)) dispatch({ type: 'end', reason: 'consent' })
  }

  const setInterrupt = (on: boolean) => {
    setInterruptByTalking(storage, on)
    emit({ interrupt: on })
    if (!on) mic.disableInterrupt()
  }

  return {
    setBook,
    press,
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
    answer,
    listen,
    reset,
    setConsented,
    setSpeak: (on) => {
      setSpeakAnswers(storage, on)
      emit({ speak: on })
    },
    setInterrupt,
    state: () => state,
  }
}
