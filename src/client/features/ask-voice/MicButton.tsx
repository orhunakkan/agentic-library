import { Popover } from '@base-ui/react/popover'
import { Switch } from '@base-ui/react/switch'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { ChevronDown, Mic, MicAudioLines, MicOff, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '~/client/lib/cn'
import type { AskVoice } from './use-ask-voice'
import { INTERRUPT_NOTE, LOCAL_LINE, languageLine, onlineLine } from './voice-messages'

const round =
  'grid size-9 shrink-0 place-items-center rounded-full text-r-ink transition hover:bg-r-line/60 eink:hover:bg-transparent disabled:opacity-40'

/** The Ask panel's on/off switches, here and the whole-book switch above the thread: the track, then its thumb. */
export const switchRoot =
  'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border border-r-line bg-r-line/70 p-0.5 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-r-accent data-[checked]:border-r-accent data-[checked]:bg-r-accent eink:bg-r-paper eink:data-[checked]:bg-r-accent'
export const switchThumb =
  'size-4.5 rounded-full bg-r-paper shadow transition-transform data-[checked]:translate-x-4 eink:bg-r-ink eink:data-[checked]:bg-r-paper'

/** The microphone's label: what a press does now. */
function micLabel({ phase, talking }: AskVoice['turn']): MessageDescriptor {
  if (phase === 'listening') return msg`Stop and send`
  if (talking && (phase === 'sending' || phase === 'speaking')) return msg`Interrupt and ask`
  return msg`Ask by voice`
}

/** The microphone, and beside it the button that starts a conversation; `busy` while Ask answers. */
export function MicButton({ voice, busy }: { voice: AskVoice; busy: boolean }) {
  const { t } = useLingui()
  const { talking } = voice.turn
  const listening = voice.turn.phase === 'listening'
  return (
    <div className="flex shrink-0 items-center">
      {voice.canConverse && !talking && (
        <button
          type="button"
          onClick={voice.converse}
          disabled={busy}
          aria-label={t`Talk with the book`}
          title={t`Talk with the book`}
          data-testid="ask-conversation"
          className={round}
        >
          <MicAudioLines className="size-4.5" aria-hidden />
        </button>
      )}
      {listening && !talking && (
        <button
          type="button"
          onClick={voice.cancel}
          aria-label={t`Cancel`}
          data-testid="ask-voice-cancel"
          className={cn(round, 'text-r-muted hover:text-r-ink')}
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
      <button
        type="button"
        onClick={voice.press}
        disabled={voice.turn.phase === 'downloading'}
        aria-pressed={listening}
        aria-label={t(micLabel(voice.turn))}
        data-testid="ask-voice"
        className={cn(
          round,
          listening && 'bg-r-accent/15 text-r-accent hover:bg-r-accent/20 eink:bg-r-ink eink:text-r-paper',
        )}
      >
        {listening ? <MicOff className="size-4.5" aria-hidden /> : <Mic className="size-4.5" aria-hidden />}
      </button>
      <VoiceMenu voice={voice} />
    </div>
  )
}

function Row({
  label,
  checked,
  onChange,
  testId,
  children,
}: {
  label: string
  checked: boolean
  onChange: (on: boolean) => void
  testId: string
  children?: ReactNode
}) {
  return (
    <div className="py-1.5">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Switch.Root renders the switch button this label wraps */}
      <label className="flex cursor-pointer items-center justify-between gap-3 text-[13.5px]">
        <span>{label}</span>
        <Switch.Root
          checked={checked}
          onCheckedChange={onChange}
          aria-label={label}
          data-testid={testId}
          className={switchRoot}
        >
          <Switch.Thumb className={switchThumb} />
        </Switch.Root>
      </label>
      {children}
    </div>
  )
}

function VoiceMenu({ voice }: { voice: AskVoice }) {
  const { t } = useLingui()
  return (
    <Popover.Root onOpenChange={(open) => open && voice.probe()}>
      <Popover.Trigger
        aria-label={t`Ask by voice settings`}
        data-testid="ask-voice-menu"
        className="grid h-9 w-6 shrink-0 place-items-center rounded-full text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink data-popup-open:text-r-ink"
      >
        <ChevronDown className="size-3.5" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={8} collisionPadding={12} className="z-[100]">
          <Popover.Popup className="w-[min(300px,calc(100vw-24px))] origin-[var(--transform-origin)] rounded-2xl border border-r-line bg-r-paper px-4 py-3 font-sans text-r-ink shadow-[0_30px_70px_-24px_rgba(9,13,27,.45)] transition duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
            <Popover.Title className="sr-only">{t`Ask by voice`}</Popover.Title>
            <Row
              label={t`Read answers aloud`}
              checked={voice.speak}
              onChange={voice.setSpeak}
              testId="ask-voice-speak"
            />
            {voice.mode === 'local' && (
              <Row
                label={t`Interrupt by talking`}
                checked={voice.interrupt}
                onChange={voice.setInterrupt}
                testId="ask-voice-interrupt"
              >
                <p className="mt-0.5 pr-12 text-[12.5px] leading-snug text-r-muted">{t(INTERRUPT_NOTE)}</p>
              </Row>
            )}
            {voice.online && (
              <Row
                label={t`Use online recognition`}
                checked={voice.consented}
                onChange={voice.setConsented}
                testId="ask-voice-online-switch"
              >
                <p className="mt-0.5 pr-12 text-[12.5px] leading-snug text-r-muted">{t(onlineLine(voice.vendor))}</p>
              </Row>
            )}
            <div className="mt-2 space-y-1 border-t border-r-line pt-2.5 text-[12.5px] leading-snug text-r-muted">
              {voice.mode === 'local' && <p data-testid="ask-voice-local">{t(LOCAL_LINE)}</p>}
              <p>{t(languageLine(voice.language))}</p>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
