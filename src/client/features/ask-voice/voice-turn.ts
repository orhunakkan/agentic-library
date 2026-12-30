import { QUESTION_MAX } from '~/client/features/ask/ask-client'
import { codePointCount } from '~/shared/lib/code-point-count'
import { collapse } from '~/shared/read-aloud/sentences'
import type { Mode } from './recognition'
import { type VoiceErrorCode, voiceErrorCode } from './voice-messages'

export type Phase = 'idle' | 'offer' | 'downloading' | 'consent' | 'listening' | 'sending' | 'speaking' | 'error'

/** The questions one conversation may ask, as a television could keep it going on the reader's key. */
export const MAX_QUESTIONS = 20

export interface VoiceTurn {
  phase: Phase
  /** Whether a conversation is on: the microphone opens again after each answer. */
  talking: boolean
  /** The questions this conversation has asked. */
  asked: number
  /** Whether this conversation's speech is recognised on the device, as each opening of the microphone is. */
  local: boolean
  heard: string
  stopping: boolean
  failed: boolean
  ready: boolean
  error: VoiceErrorCode | null
  streaming: boolean
  drained: boolean
  listen: number | null
}

export type Effect =
  | { type: 'hush' }
  | { type: 'listen'; local: boolean }
  /** Plays the tone, then listens: how a conversation opens the microphone. */
  | { type: 'cue-listen'; local: boolean }
  /** Ends a conversation, playing the book on if it was playing. `limit` when the questions ran out. */
  | { type: 'carry-on'; limit: boolean }
  /** Says a conversation ended, leaving the book as it is. */
  | { type: 'ended' }
  | { type: 'stop-listening' }
  | { type: 'abort-listening' }
  | { type: 'install' }
  | { type: 'consented' }
  | { type: 'send'; text: string }
  | { type: 'say'; utterances: string[] }
  | { type: 'append'; utterances: string[] }
  | { type: 'stop-speaking' }
  | { type: 'stop-answer' }

export type VoiceEvent =
  | { type: 'press'; mode: Mode; consented: boolean }
  | { type: 'converse'; mode: Mode; consented: boolean }
  /** `consent` when the reader turned online recognition off, which a conversation listening online can't go on without. */
  | { type: 'end'; reason: EndReason }
  /** The reader started talking over an answer: `text` is what they said, which the recognition hearing it goes on with. */
  | { type: 'reader-spoke'; text: string }
  | { type: 'download' }
  | { type: 'use-online'; consented: boolean }
  | { type: 'not-now' }
  | { type: 'installed'; ok: boolean }
  | { type: 'consent' }
  | { type: 'decline' }
  | { type: 'interim'; text: string }
  | { type: 'final'; text: string }
  | { type: 'recognition-error'; code: string }
  | { type: 'cancel' }
  | { type: 'answer-text'; utterances: string[]; speak: boolean }
  | { type: 'answer-end'; outcome: 'done' | 'failed' | 'stopped'; utterances: string[]; speak: boolean }
  | { type: 'speech-idle' }
  | { type: 'speech-failed' }
  | { type: 'speech-interrupted' }
  | { type: 'listen-answer'; index: number; utterances: string[] }
  | { type: 'stop-speaking' }
  | { type: 'typed-send' }
  | { type: 'reset' }

/** What ended a conversation from outside it. Only the reader's own End plays the book on. */
export type EndReason = 'reader' | 'hidden' | 'book' | 'consent'

export const IDLE: VoiceTurn = {
  phase: 'idle',
  talking: false,
  asked: 0,
  local: false,
  heard: '',
  stopping: false,
  failed: false,
  ready: false,
  error: null,
  streaming: false,
  drained: false,
  listen: null,
}

export interface Step {
  turn: VoiceTurn
  effects: Effect[]
}

const at = (phase: Phase, patch: Partial<VoiceTurn> = {}): VoiceTurn => ({ ...IDLE, phase, ...patch })
const same = (turn: VoiceTurn): Step => ({ turn, effects: [] })
/** Back to idle, running `effects` on the way. */
const idle = (effects: Effect[] = []): Step => ({ turn: IDLE, effects })
/** Shows `error`, running `effects` on the way. */
const erred = (error: VoiceErrorCode, effects: Effect[] = []): Step => ({ turn: at('error', { error }), effects })

function leave(turn: VoiceTurn): Effect[] {
  if (turn.phase === 'listening') return [{ type: 'abort-listening' }]
  if (turn.phase === 'speaking') return [{ type: 'stop-speaking' }]
  return []
}

type Conversation = Pick<VoiceTurn, 'talking' | 'asked' | 'local'>

const NO_CONVERSATION: Conversation = { talking: false, asked: 0, local: false }

/** The conversation `turn` is in, or none, for the turn that follows it. */
const conversationOf = ({ talking, asked, local }: VoiceTurn): Conversation => ({ talking, asked, local })

/** Listens after a press: in a conversation with the tone first, and from then on in the same way. */
const listening = (
  conversation: Conversation,
  local: boolean,
  before: Effect[] = [],
  patch: Partial<VoiceTurn> = {},
): Step =>
  conversation.talking
    ? {
        turn: at('listening', { ...patch, ...conversation, local }),
        effects: [...before, { type: 'hush' }, { type: 'cue-listen', local }],
      }
    : { turn: at('listening', patch), effects: [...before, { type: 'hush' }, { type: 'listen', local }] }

/** Opens the microphone for a conversation's next question, or ends it after its last. */
function nextQuestion(turn: VoiceTurn, before: Effect[] = []): Step {
  if (turn.asked >= MAX_QUESTIONS) {
    const stops = before.filter(({ type }) => type !== 'hush')
    return idle([...stops, { type: 'carry-on', limit: true }])
  }
  return {
    turn: at('listening', conversationOf(turn)),
    effects: [...before, { type: 'cue-listen', local: turn.local }],
  }
}

/** Where a spoken answer leads once it is over: to the next question in a conversation, otherwise nowhere. */
const answered = (turn: VoiceTurn): Step => (turn.talking ? nextQuestion(turn) : idle())

const SILENCE: Effect[] = [{ type: 'carry-on', limit: false }]

const stopsOf = (turn: VoiceTurn): Effect[] => [
  ...(answering(turn) ? [{ type: 'stop-answer' } as const] : []),
  ...(turn.phase === 'speaking' ? [{ type: 'stop-speaking' } as const] : []),
]

/** Cuts an answer short by hand, in a conversation: the answer and the speech stop, and the microphone opens. */
const interrupted = (turn: VoiceTurn): Step => nextQuestion(turn, [...stopsOf(turn), { type: 'hush' }])

function endOf(turn: VoiceTurn, reason: EndReason): Step {
  if (!turn.talking) return same(turn)
  if (reason === 'reader') return idle([...leave(turn), ...SILENCE])
  if (reason === 'hidden' && (turn.phase === 'sending' || turn.phase === 'speaking'))
    return { turn: { ...turn, ...NO_CONVERSATION }, effects: [{ type: 'ended' }] }
  return idle([...leave(turn), { type: 'ended' }])
}

const answering = (turn: VoiceTurn) => turn.phase === 'sending' || (turn.phase === 'speaking' && turn.streaming)

function pressOf(turn: VoiceTurn, event: Extract<VoiceEvent, { type: 'press' | 'converse' }>): Step {
  const starts = event.type === 'converse'
  if (turn.phase === 'downloading' || (starts && turn.talking)) return same(turn)
  if (turn.phase === 'listening' && !starts) {
    return turn.stopping ? same(turn) : { turn: { ...turn, stopping: true }, effects: [{ type: 'stop-listening' }] }
  }
  if (turn.talking && (turn.phase === 'sending' || turn.phase === 'speaking')) return interrupted(turn)
  const conversation = starts ? { ...NO_CONVERSATION, talking: true } : conversationOf(turn)
  const before: Effect[] = turn.phase === 'listening' ? [{ type: 'abort-listening' }] : stopsOf(turn)
  if (event.mode === 'local') return listening(conversation, true, before)
  if (event.mode === 'downloadable') return { turn: at('offer', conversation), effects: before }
  if (event.mode === 'online')
    return event.consented
      ? listening(conversation, false, before)
      : { turn: at('consent', conversation), effects: before }
  return erred('unsupported', before)
}

function answerTextOf(turn: VoiceTurn, event: Extract<VoiceEvent, { type: 'answer-text' }>): Step {
  if (turn.phase === 'sending') {
    if (!event.speak) return idle()
    if (!event.utterances.length) return same(turn)
    return {
      turn: at('speaking', { ...conversationOf(turn), streaming: true }),
      effects: [{ type: 'say', utterances: event.utterances }],
    }
  }
  if (turn.phase === 'speaking' && turn.streaming && event.utterances.length)
    return { turn: { ...turn, drained: false }, effects: [{ type: 'append', utterances: event.utterances }] }
  return same(turn)
}

function answerEndOf(turn: VoiceTurn, event: Extract<VoiceEvent, { type: 'answer-end' }>): Step {
  if (turn.phase === 'sending') {
    if (event.outcome === 'done' && event.speak && event.utterances.length)
      return {
        turn: at('speaking', conversationOf(turn)),
        effects: [{ type: 'say', utterances: event.utterances }],
      }
    if (turn.talking && event.outcome === 'stopped') return nextQuestion(turn, [{ type: 'hush' }])
    return event.outcome === 'done' ? answered(turn) : idle()
  }
  if (turn.phase !== 'speaking' || !turn.streaming) return same(turn)
  if (event.outcome === 'stopped')
    return turn.talking
      ? nextQuestion(turn, [{ type: 'stop-speaking' }, { type: 'hush' }])
      : idle([{ type: 'stop-speaking' }])
  /** What was complete of an answer that failed is still said, and the conversation is over. */
  const rest: VoiceTurn = { ...turn, ...(event.outcome === 'failed' ? NO_CONVERSATION : {}), streaming: false }
  if (event.utterances.length)
    return {
      turn: { ...rest, drained: false },
      effects: [{ type: 'append', utterances: event.utterances }],
    }
  return turn.drained ? answered(rest) : same(rest)
}

function listenAnswerOf(turn: VoiceTurn, event: Extract<VoiceEvent, { type: 'listen-answer' }>): Step {
  const before: Effect[] = turn.phase === 'listening' ? [{ type: 'abort-listening' }] : []
  if (!event.utterances.length) {
    if (turn.phase === 'listening') return idle(before)
    if (turn.talking) return { turn: { ...turn, ...NO_CONVERSATION }, effects: before }
    return same(turn)
  }
  return {
    turn: at('speaking', { listen: event.index }),
    effects: [...before, { type: 'hush' }, { type: 'say', utterances: event.utterances }],
  }
}

type SetupEvent = Extract<
  VoiceEvent,
  { type: 'download' | 'use-online' | 'not-now' | 'installed' | 'consent' | 'decline' }
>

function setupOf(turn: VoiceTurn, event: SetupEvent): Step {
  switch (event.type) {
    case 'download':
      return turn.phase === 'offer'
        ? { turn: at('downloading', conversationOf(turn)), effects: [{ type: 'install' }] }
        : same(turn)
    case 'use-online':
      if (turn.phase !== 'offer') return same(turn)
      return event.consented
        ? listening(conversationOf(turn), false)
        : { turn: at('consent', conversationOf(turn)), effects: [] }
    case 'not-now':
      return turn.phase === 'offer' ? idle() : same(turn)
    case 'installed':
      if (turn.phase !== 'downloading') return same(turn)
      return event.ok
        ? listening(conversationOf(turn), true, [], { ready: true })
        : { turn: at('offer', { ...conversationOf(turn), failed: true }), effects: [] }
    case 'consent':
      return turn.phase === 'consent' ? listening(conversationOf(turn), false, [{ type: 'consented' }]) : same(turn)
    case 'decline':
      return turn.phase === 'consent' ? idle() : same(turn)
  }
}

type RecognitionEvent = Extract<VoiceEvent, { type: 'interim' | 'final' | 'recognition-error' }>

function recognitionOf(turn: VoiceTurn, event: RecognitionEvent): Step {
  if (turn.phase !== 'listening') return same(turn)
  switch (event.type) {
    case 'interim':
      return same({ ...turn, heard: collapse(event.text) })
    case 'final': {
      const text = collapse(event.text)
      if (!text) return turn.talking ? idle(SILENCE) : erred('empty')
      if (codePointCount(text) > QUESTION_MAX) return erred('too-long')
      const { talking, asked, local } = turn
      return {
        turn: at('sending', { ready: turn.ready, talking, asked: talking ? asked + 1 : 0, local }),
        effects: [{ type: 'send', text }],
      }
    }
    case 'recognition-error':
      if (event.code === 'aborted') return idle(turn.talking ? [{ type: 'ended' }] : [])
      if (turn.talking && event.code === 'no-speech') return idle(SILENCE)
      return erred(voiceErrorCode(event.code))
  }
}

type SpeechEvent = Extract<
  VoiceEvent,
  { type: 'reader-spoke' | 'speech-idle' | 'speech-failed' | 'speech-interrupted' | 'stop-speaking' }
>

function speechOf(turn: VoiceTurn, event: SpeechEvent): Step {
  if (turn.phase !== 'speaking') return same(turn)
  switch (event.type) {
    case 'reader-spoke':
      if (!turn.talking || turn.asked >= MAX_QUESTIONS) return same(turn)
      return {
        turn: at('listening', { ...conversationOf(turn), heard: collapse(event.text) }),
        effects: stopsOf(turn),
      }
    case 'speech-idle':
      return turn.streaming ? same({ ...turn, drained: true }) : answered(turn)
    case 'speech-failed':
      return erred('voice-failed')
    case 'speech-interrupted':
      return idle(turn.talking ? [{ type: 'ended' }] : [])
    case 'stop-speaking':
      return turn.talking ? interrupted(turn) : idle([{ type: 'stop-speaking' }])
  }
}

export function step(turn: VoiceTurn, event: VoiceEvent): Step {
  switch (event.type) {
    case 'press':
    case 'converse':
      return pressOf(turn, event)
    case 'end':
      return endOf(turn, event.reason)
    case 'download':
    case 'use-online':
    case 'not-now':
    case 'installed':
    case 'consent':
    case 'decline':
      return setupOf(turn, event)
    case 'interim':
    case 'final':
    case 'recognition-error':
      return recognitionOf(turn, event)
    case 'cancel':
      if (turn.phase === 'listening') return turn.talking ? endOf(turn, 'reader') : idle([{ type: 'abort-listening' }])
      if (['offer', 'consent', 'downloading', 'error'].includes(turn.phase)) return idle()
      return same(turn)
    case 'answer-text':
      return answerTextOf(turn, event)
    case 'answer-end':
      return answerEndOf(turn, event)
    case 'reader-spoke':
    case 'speech-idle':
    case 'speech-failed':
    case 'speech-interrupted':
    case 'stop-speaking':
      return speechOf(turn, event)
    case 'listen-answer':
      return listenAnswerOf(turn, event)
    case 'typed-send':
      return turn.phase === 'idle' || turn.phase === 'sending' ? same(turn) : idle(leave(turn))
    case 'reset':
      return idle(leave(turn))
  }
}

export function statusOf(turn: VoiceTurn): 'listening' | 'sending' | 'speaking' | null {
  if (turn.phase === 'listening' || turn.phase === 'sending' || turn.phase === 'speaking') return turn.phase
  return null
}
