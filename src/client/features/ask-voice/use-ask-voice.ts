import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { useAsk } from '~/client/features/ask/use-ask'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { browserTimers } from '~/client/features/read-aloud/speaker'
import { browserStorage } from '~/client/lib/storage-keys'
import { createCue } from './cue'
import { openMicrophone } from './microphone'
import { browserRecognition, createRecognition, vendorOf } from './recognition'
import { bookLanguageName } from './voice-messages'
import { type AnswerOutcome, createVoiceSession, type VoiceSession } from './voice-session'
import { keepAwake } from './wake-lock'

type AskState = ReturnType<typeof useAsk>

export interface AskVoiceOptions {
  ask: AskState
  lang: string
  privateBook: boolean
  active: boolean
  /** Asks a spoken question, saying whether it is part of a conversation. */
  send: (text: string, conversation: boolean) => void
}

export function useAskVoice({ ask, lang, privateBook, active, send }: AskVoiceOptions) {
  const { i18n } = useLingui()
  const { readAloud, now } = usePlayer()
  const latest = useRef({ ask, send, aside: readAloud.aside })
  latest.current = { ask, send, aside: readAloud.aside }
  const [session] = useState<VoiceSession>(() => {
    const ctor = browserRecognition()
    return createVoiceSession({
      recognition: ctor && createRecognition({ ctor, timers: browserTimers }),
      aside: () => latest.current.aside,
      storage: browserStorage(),
      send: (text, conversation) => latest.current.send(text, conversation),
      stopAnswer: () => latest.current.ask.stop(),
      busy: () => latest.current.ask.busy,
      cue: createCue,
      keepAwake,
      openMicrophone,
      onState: (next) => setState(next),
    })
  })
  const [state, setState] = useState(session.state)
  const [browser, setBrowser] = useState<{ supported: boolean; vendor: ReturnType<typeof vendorOf> }>({
    supported: false,
    vendor: null,
  })

  useEffect(() => {
    setBrowser({ supported: browserRecognition() !== null, vendor: vendorOf(navigator.userAgent) })
    return session.reset
  }, [session])
  useEffect(() => session.setBook(lang, privateBook), [session, lang, privateBook])
  const open = active && !ask.lent
  useEffect(() => {
    if (!open) session.reset()
  }, [session, open])

  /** A conversation ends when the book starts to play; one that begins while it plays pauses it itself. */
  const playing = now.source !== null && now.playing
  const wasPlaying = useRef(playing)
  useEffect(() => {
    if (playing && !wasPlaying.current) session.end('book')
    wasPlaying.current = playing
  }, [session, playing])

  useEffect(() => {
    const last = ask.thread.turns.at(-1)
    const lastAnswer = last?.role === 'assistant' ? last : null
    let outcome: AnswerOutcome = 'done'
    if (ask.failure) outcome = 'failed'
    else if (lastAnswer?.stopped) outcome = 'stopped'
    session.answer(ask.pending?.text ?? null, outcome, lastAnswer?.text ?? null)
  }, [session, ask.pending, ask.failure, ask.thread])

  const { talking } = state.turn
  useEffect(() => {
    if (!talking) return
    const onHidden = () => {
      if (document.visibilityState === 'hidden') session.end('hidden')
    }
    document.addEventListener('visibilitychange', onHidden)
    return () => document.removeEventListener('visibilitychange', onHidden)
  }, [talking, session])

  const escapable = talking || state.turn.phase === 'listening'
  useEffect(() => {
    if (!escapable) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      /** A menu or dialog over the panel closes first, unless it is the one the conversation is in. */
      const over = event.target instanceof Element ? event.target.closest('[role="dialog"],[role="menu"]') : null
      if (over && !over.querySelector('[data-testid="ask-conversation-bar"]')) return
      event.preventDefault()
      event.stopPropagation()
      if (session.state().turn.talking) session.end('reader')
      else session.cancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [escapable, session])

  return {
    ...state,
    ...browser,
    canListen: readAloud.supported,
    /** A conversation needs both: to hear the reader, and to say the answers. */
    canConverse: browser.supported && readAloud.supported,
    language: bookLanguageName(lang, i18n.locale),
    press: session.press,
    converse: session.converse,
    end: session.end,
    probe: session.probe,
    listen: session.listen,
    reset: session.reset,
    setConsented: session.setConsented,
    setSpeak: session.setSpeak,
    setInterrupt: session.setInterrupt,
    download: session.download,
    useOnline: session.useOnline,
    notNow: session.notNow,
    consent: session.consent,
    decline: session.decline,
    cancel: session.cancel,
    stopSpeaking: session.stopSpeaking,
    typedSend: session.typedSend,
  }
}

export type AskVoice = ReturnType<typeof useAskVoice>
