import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react/macro'
import { Mic, MicOff } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef } from 'react'
import { cn } from '~/client/lib/cn'
import type { AskVoice } from './use-ask-voice'
import {
  ANSWERING_MIC_OFF,
  CONVERSATION_CONSENT,
  CONVERSATION_ENDED,
  CONVERSATION_STARTED,
  CONVERSATION_STATUS,
  consentText,
  downloadingText,
  ELEVENLABS_NOTE,
  offerText,
  READY_TEXT,
  STATUS,
  voiceErrorText,
} from './voice-messages'
import { statusOf } from './voice-turn'

const card = 'mb-2 rounded-xl border border-r-line bg-r-page px-3.5 py-3 text-[13.5px] leading-relaxed'
const primary =
  'inline-flex min-h-9 items-center rounded-full bg-r-accent px-4 text-[13px] font-semibold text-r-paper transition hover:brightness-105'
const secondary =
  'inline-flex min-h-9 items-center rounded-full border border-r-line px-4 text-[13px] font-medium transition hover:border-r-accent/60'

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-2 flex flex-wrap gap-2">{children}</div>
}

/** Whether the focus went with something that left the page, such as the start button as a conversation began. */
const focusLost = () => !document.activeElement || document.activeElement === document.body

/**
 * Where focus goes back to once a conversation ends: its start button, or the microphone while Ask still answers. Both
 * are looked for in `scope`, the question box the conversation was in, so another panel's are never taken.
 */
function focusStart(scope: ParentNode) {
  const start = scope.querySelector<HTMLButtonElement>('[data-testid="ask-conversation"]:not(:disabled)')
  ;(start ?? scope.querySelector<HTMLElement>('[data-testid="ask-voice"]'))?.focus()
}

function conversationStatusText(status: ReturnType<typeof statusOf>, micOpen: boolean): MessageDescriptor | null {
  if (status === 'speaking' && !micOpen) return ANSWERING_MIC_OFF
  if (status) return CONVERSATION_STATUS[status]
  return null
}

/** Told once the conversation listens, rather than while a card still waits for the reader. */
function conversationAnnouncement({
  talking,
  asking,
  ended,
}: {
  talking: boolean
  asking: boolean
  ended: AskVoice['ended']
}): MessageDescriptor | null {
  if (talking) return asking ? null : CONVERSATION_STARTED
  if (ended) return CONVERSATION_ENDED[ended]
  return null
}

/**
 * While a conversation is on: what it is doing, and whether the microphone is on, in words, with End conversation. It
 * isn't a live region, as a screen reader talking over the answer, or into the open microphone, would spoil both.
 */
function ConversationBar({ voice }: { voice: AskVoice }) {
  const { t } = useLingui()
  const end = useRef<HTMLButtonElement>(null)
  const focused = useRef(false)
  const status = statusOf(voice.turn)
  useEffect(() => {
    /** The start button went as the conversation began, taking the focus with it. */
    if (focusLost()) end.current?.focus()
    const scope = end.current?.closest('[data-ask-question]') ?? document
    return () => {
      if (focused.current) requestAnimationFrame(() => focusStart(scope))
    }
  }, [])
  const words = conversationStatusText(status, voice.micOpen)
  const MicIcon = voice.micOpen ? Mic : MicOff
  return (
    <div
      className="mb-2 flex items-center gap-2.5 rounded-xl border border-r-line bg-r-page py-2 pr-2 pl-3 text-[13.5px] leading-snug"
      data-testid="ask-conversation-bar"
    >
      <MicIcon
        className={cn('size-4 shrink-0', voice.micOpen ? 'text-r-accent' : 'text-r-muted')}
        role="img"
        aria-label={voice.micOpen ? t`Microphone on` : t`Microphone off`}
      />
      <p className="min-w-0 flex-1">{words ? t(words) : ''}</p>
      <button
        type="button"
        ref={end}
        onClick={() => voice.end('reader')}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={() => {
          focused.current = false
        }}
        data-testid="ask-conversation-end"
        className={cn(secondary, 'shrink-0')}
      >
        {t`End conversation`}
      </button>
    </div>
  )
}

function OfferCard({ voice, downloadRef }: { voice: AskVoice; downloadRef: RefObject<HTMLButtonElement | null> }) {
  const { t } = useLingui()
  const { turn, language } = voice
  return (
    <div className={card} data-testid="ask-voice-offer">
      {turn.failed ? (
        <p role="alert" data-testid="ask-voice-error">
          {t(voiceErrorText('download-failed', language))}
        </p>
      ) : (
        <p>{t(offerText(language))}</p>
      )}
      <Actions>
        <button
          type="button"
          ref={downloadRef}
          onClick={voice.download}
          className={primary}
          data-testid="ask-voice-download"
        >
          {t`Download`}
        </button>
        {voice.online && (
          <button type="button" onClick={voice.useOnline} className={secondary} data-testid="ask-voice-use-online">
            {t`Use online recognition`}
          </button>
        )}
        <button type="button" onClick={voice.notNow} className={secondary} data-testid="ask-voice-not-now">
          {t`Not now`}
        </button>
      </Actions>
    </div>
  )
}

function ConsentCard({ voice, agreeRef }: { voice: AskVoice; agreeRef: RefObject<HTMLButtonElement | null> }) {
  const { t } = useLingui()
  return (
    <div className={card} data-testid="ask-voice-online-note">
      <p>{t(consentText(voice.vendor))}</p>
      {voice.turn.talking && <p className="mt-1">{t(CONVERSATION_CONSENT)}</p>}
      <Actions>
        <button
          type="button"
          ref={agreeRef}
          onClick={voice.consent}
          className={primary}
          data-testid="ask-voice-online-ok"
        >
          {t`Use voice`}
        </button>
        <button type="button" onClick={voice.decline} className={secondary} data-testid="ask-voice-online-cancel">
          {t`Cancel`}
        </button>
      </Actions>
    </div>
  )
}

function VoiceStatusLine({
  status,
  speaking,
  onStopSpeaking,
}: {
  status: ReturnType<typeof statusOf>
  speaking: boolean
  onStopSpeaking: () => void
}) {
  const { t } = useLingui()
  return (
    <div className={cn('flex items-center gap-2 text-[13px] text-r-muted', (status || speaking) && 'mb-2')}>
      <p aria-live="polite" className="flex items-center gap-2" data-testid="ask-voice-status">
        {status === 'listening' && (
          <span aria-hidden className="size-2 rounded-full bg-r-accent motion-safe:animate-pulse" />
        )}
        {status ? t(STATUS[status]) : ''}
      </p>
      {speaking && (
        <button
          type="button"
          onClick={onStopSpeaking}
          data-testid="ask-voice-stop-speaking"
          className="ml-auto inline-flex min-h-9 items-center rounded-full border border-r-line px-3.5 text-[13px] text-r-ink transition hover:border-r-accent/60"
        >
          {t`Stop speaking`}
        </button>
      )}
    </div>
  )
}

export function VoiceNotices({ voice }: { voice: AskVoice }) {
  const { t } = useLingui()
  const { turn, language } = voice
  const { talking } = turn
  /** While talking the bar says what the status would, so the status stays empty. */
  const status = talking ? null : statusOf(turn)
  const asking = turn.phase === 'offer' || turn.phase === 'downloading' || turn.phase === 'consent'
  const said = conversationAnnouncement({ talking, asking, ended: voice.ended })
  const download = useRef<HTMLButtonElement>(null)
  const agree = useRef<HTMLButtonElement>(null)
  const { phase } = turn
  useEffect(() => {
    /** A conversation that starts at a card gives it the focus the start button had. */
    if (!talking || !focusLost()) return
    if (phase === 'offer') download.current?.focus()
    else if (phase === 'consent') agree.current?.focus()
  }, [talking, phase])
  return (
    <>
      <p className="sr-only" role="status" data-testid="ask-conversation-status">
        {said ? t(said) : ''}
      </p>
      {talking && !asking && <ConversationBar voice={voice} />}
      {!talking && voice.ended && (
        <p className="mb-2 text-[12.5px] text-r-muted" data-testid="ask-conversation-ended">
          {t(CONVERSATION_ENDED[voice.ended])}
        </p>
      )}
      {turn.phase === 'offer' && <OfferCard voice={voice} downloadRef={download} />}
      {turn.phase === 'downloading' && (
        <div className={card} data-testid="ask-voice-downloading">
          <p>{t(downloadingText(language))}</p>
          <Actions>
            <button type="button" onClick={voice.cancel} className={secondary} data-testid="ask-voice-download-cancel">
              {t`Cancel`}
            </button>
          </Actions>
        </div>
      )}
      {turn.phase === 'consent' && <ConsentCard voice={voice} agreeRef={agree} />}
      {turn.phase === 'error' && turn.error && (
        <p role="alert" className={card} data-testid="ask-voice-error">
          {t(voiceErrorText(turn.error, language, voice.vendor))}
        </p>
      )}
      {turn.ready && (
        <p className="mb-2 text-[12.5px] text-r-muted" data-testid="ask-voice-ready">
          {t(READY_TEXT)}
        </p>
      )}
      {voice.elevenLabsNote && (
        <p className="mb-2 text-[12.5px] text-r-muted" data-testid="ask-voice-elevenlabs-note">
          {t(ELEVENLABS_NOTE)}
        </p>
      )}
      <VoiceStatusLine status={status} speaking={turn.phase === 'speaking'} onStopSpeaking={voice.stopSpeaking} />
    </>
  )
}
