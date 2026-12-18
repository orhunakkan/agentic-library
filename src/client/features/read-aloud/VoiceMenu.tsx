import { Menu } from '@base-ui/react/menu'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { AudioLines, Check, Download, RotateCw, Trash2 } from 'lucide-react'
import { menuItem, menuPopup } from '~/client/components/menu-styles'
import { useSignedIn } from '~/client/features/bookmarks/use-audio-bookmarks'
import { pill } from '~/client/features/player/PlayerFrames'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { useOnline } from '~/client/lib/use-online'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { ENDPOINT_VOICE_PREFIX, OPENAI_VOICE_PREFIX } from './cloud-speaker'
import type { CloudVoices } from './controller'
import { GENDER_TEXT, KOKORO_NOTE, LOCAL_NOTE, localVoiceDetail, removeLabel, SLOW_NOTE } from './messages'
import type { LocalVoiceState } from './piper/folio-downloads'
import { cloudNote, onlineNote, regionName, type VoiceLike, voiceName } from './voices'

const groupLabel = 'px-3 pt-2 pb-1 text-[12px] font-semibold tracking-[0.08em] text-muted uppercase'
const note = 'mx-1.5 mt-1 border-t border-line px-1.5 pt-2.5 pb-1.5 text-[12.5px] leading-snug text-muted'

const noteLink = 'font-medium text-accent underline underline-offset-2 outline-none data-highlighted:bg-panel'

function VoiceItem({ voice, details }: { voice: VoiceLike; details: (string | null)[] }) {
  return (
    <Menu.RadioItem
      value={voice.voiceURI}
      closeOnClick
      label={voiceName(voice)}
      className={menuItem}
      data-testid="voice-option"
      data-key={voice.voiceURI}
    >
      <span className="grid size-4 shrink-0 place-items-center self-start pt-1">
        <Menu.RadioItemIndicator>
          <Check className="size-4 text-accent" aria-hidden />
        </Menu.RadioItemIndicator>
      </span>
      <span className="min-w-0">
        <span className="block">{voiceName(voice)}</span>
        {details.filter(Boolean).map((line) => (
          <span key={line} className="block text-[12.5px] leading-snug text-muted">
            {line}
          </span>
        ))}
      </span>
    </Menu.RadioItem>
  )
}

function FolioVoiceOption({
  localVoice,
  online,
  onDownload,
}: {
  localVoice: LocalVoiceState
  online: boolean
  onDownload: (id: string) => void
}) {
  const { t, i18n } = useLingui()
  const { lang, gender } = localVoice.voice
  const labels = [regionName(lang, intlLocale(i18n.locale)), gender ? t(GENDER_TEXT[gender]) : null]
  const detail = t(localVoiceDetail({ ...localVoice, labels: labels.filter(Boolean).join(' · ') || null }, online))
  const kokoroNote = localVoice.engine === 'kokoro' ? t(KOKORO_NOTE) : null
  if (localVoice.state === 'ready') return <VoiceItem voice={localVoice.voice} details={[detail, kokoroNote]} />
  return (
    <Menu.Item
      disabled={localVoice.state === 'downloading' || !online}
      closeOnClick
      onClick={() => onDownload(localVoice.id)}
      label={localVoice.voice.name}
      className={`${menuItem} data-disabled:opacity-70`}
      data-testid="voice-folio-download"
      data-key={localVoice.id}
    >
      <span className="grid size-4 shrink-0 place-items-center self-start pt-1">
        <Download className="size-4 text-muted" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block">{localVoice.voice.name}</span>
        <span className="block text-[12.5px] leading-snug text-muted">{detail}</span>
        {kokoroNote && <span className="block text-[12.5px] leading-snug text-muted">{kokoroNote}</span>}
      </span>
    </Menu.Item>
  )
}

function FolioGroup({ value, pick }: { value: string | null; pick: (uri: string) => void }) {
  const { t } = useLingui()
  const { readAloud } = usePlayer()
  const online = useOnline()
  const { voices, removable, slow } = readAloud.local
  if (voices.length === 0) return null
  return (
    <Menu.Group className="mb-1 border-b border-line pb-1">
      <Menu.GroupLabel className={groupLabel}>{t`Folio voice`}</Menu.GroupLabel>
      <Menu.RadioGroup value={value} onValueChange={pick}>
        {voices.map((localVoice) => (
          <FolioVoiceOption
            key={localVoice.id}
            localVoice={localVoice}
            online={online}
            onDownload={readAloud.downloadLocal}
          />
        ))}
      </Menu.RadioGroup>
      <p className={note}>
        {t(LOCAL_NOTE)}{' '}
        <Menu.LinkItem closeOnClick render={<Link to="/credits" />} data-testid="voice-credits" className={noteLink}>
          {t`Credits`}
        </Menu.LinkItem>
      </p>
      {slow && (
        <p className="px-3 pt-1 pb-2 text-[12.5px] leading-snug text-muted" data-testid="voice-folio-slow">
          {t(SLOW_NOTE)}
        </p>
      )}
      {removable > 0 && (
        <Menu.Item
          closeOnClick
          onClick={readAloud.removeLocal}
          className={`${menuItem} text-body`}
          data-testid="voice-folio-remove"
        >
          <Trash2 className="size-4 shrink-0 text-muted" aria-hidden />
          {t(removeLabel(removable))}
        </Menu.Item>
      )}
    </Menu.Group>
  )
}

function DeviceGroup({
  voices,
  showAddKey,
  value,
  pick,
}: {
  voices: VoiceLike[]
  showAddKey: boolean
  value: string | null
  pick: (uri: string) => void
}) {
  const { t, i18n } = useLingui()
  /** A device voice's region, named in the page's language, and whether its text goes online. */
  const deviceVoiceDetail = (voice: VoiceLike) => {
    const online = onlineNote(voice)
    const details = [regionName(voice.lang, intlLocale(i18n.locale)), online && t(online)]
    return details.filter(Boolean).join(' · ') || null
  }
  return (
    <Menu.Group>
      <Menu.GroupLabel className={groupLabel}>{t`On this device`}</Menu.GroupLabel>
      {voices.length > 0 ? (
        <Menu.RadioGroup value={value} onValueChange={pick}>
          {voices.map((voice) => (
            <VoiceItem key={voice.voiceURI} voice={voice} details={[deviceVoiceDetail(voice)]} />
          ))}
        </Menu.RadioGroup>
      ) : (
        <p className="px-3 py-2 text-[14px] text-body">{t`The browser’s default voice`}</p>
      )}
      <p className={note}>{t`Voices come from your device. Add more in your system’s speech settings.`}</p>
      {showAddKey && (
        <p className="px-3 pt-1 pb-2 text-[12.5px] leading-snug text-muted">
          <Trans>
            Use an ElevenLabs voice:{' '}
            <Menu.LinkItem
              closeOnClick
              render={<Link to="/account/api-keys" hash="elevenlabs" />}
              data-testid="voice-add-key"
              className={noteLink}
            >
              add your key on the API keys page
            </Menu.LinkItem>
            .
          </Trans>
        </p>
      )}
    </Menu.Group>
  )
}

function ElevenLabsGroup({
  cloud,
  cloudModel,
  value,
  pick,
  onRetry,
}: {
  cloud: CloudVoices
  cloudModel: string | null
  value: string | null
  pick: (uri: string) => void
  onRetry: () => void
}) {
  const { t } = useLingui()
  if (cloud === 'off' || cloud === 'no-key') return null
  return (
    <Menu.Group className="mt-1 border-t border-line pt-1">
      <Menu.GroupLabel className={groupLabel}>ElevenLabs</Menu.GroupLabel>
      {cloud === 'loading' && (
        <p className="px-3 py-2 text-[14px] text-body" data-testid="voice-cloud-loading">
          {t`Loading your ElevenLabs voices…`}
        </p>
      )}
      {cloud === 'failed' && (
        <div
          className="flex flex-wrap items-center gap-x-3 px-3 py-2 text-[14px] text-body"
          data-testid="voice-cloud-error"
        >
          {t`Couldn’t load your ElevenLabs voices.`}
          <Menu.Item
            closeOnClick={false}
            onClick={onRetry}
            data-testid="voice-cloud-retry"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1.5 font-semibold text-accent outline-none data-highlighted:bg-panel"
          >
            <RotateCw className="size-4" aria-hidden />
            {t`Retry`}
          </Menu.Item>
        </div>
      )}
      {cloud === 'permission' && (
        <p className="px-3 py-2 text-[14px] text-body" data-testid="voice-cloud-permission">
          {t`This key can’t read your voices. In ElevenLabs, allow it Voices (read) and Text to Speech.`}
        </p>
      )}
      {Array.isArray(cloud) &&
        (cloud.length > 0 ? (
          <Menu.RadioGroup value={value} onValueChange={pick}>
            {cloud.map((voice) => (
              <VoiceItem
                key={voice.voiceURI}
                voice={voice}
                details={[voice.labels ?? null, t(cloudNote(cloudModel))]}
              />
            ))}
          </Menu.RadioGroup>
        ) : (
          <p className="px-3 py-2 text-[14px] text-body" data-testid="voice-cloud-empty">
            {t`Your ElevenLabs account has no voices yet.`}
          </p>
        ))}
    </Menu.Group>
  )
}

/** OpenAI's voices or the endpoint's, under their own label and a note that says where the text goes. */
function KeyGroup({
  label,
  testId,
  voices,
  note: where,
  value,
  pick,
}: {
  label: string
  testId: string
  voices: VoiceLike[]
  note: string
  value: string | null
  pick: (uri: string) => void
}) {
  if (voices.length === 0) return null
  return (
    <Menu.Group className="mt-1 border-t border-line pt-1" data-testid={testId}>
      <Menu.GroupLabel className={groupLabel}>{label}</Menu.GroupLabel>
      <Menu.RadioGroup value={value} onValueChange={pick}>
        {voices.map((voice) => (
          <VoiceItem key={voice.voiceURI} voice={voice} details={[]} />
        ))}
      </Menu.RadioGroup>
      <p className={note}>{where}</p>
    </Menu.Group>
  )
}

export function VoiceMenu() {
  const { t } = useLingui()
  const { readAloud } = usePlayer()
  const signedIn = useSignedIn()
  const current = readAloud.voice
  const cloud = readAloud.cloudVoices
  const openai = readAloud.keyVoices.filter((v) => v.voiceURI.startsWith(OPENAI_VOICE_PREFIX))
  const endpoint = readAloud.keyVoices.filter((v) => v.voiceURI.startsWith(ENDPOINT_VOICE_PREFIX))
  const host = endpoint[0]?.labels
  const value = current?.voiceURI ?? null
  const pick = (uri: string) => readAloud.setVoice(uri)
  return (
    <Menu.Root>
      <Menu.Trigger className={pill} data-testid="voice-menu">
        <AudioLines className="size-4" aria-hidden />
        {t`Voice`}
        {current && (
          <span className="max-w-[16ch] truncate font-normal text-muted" data-testid="voice-current">
            {voiceName(current)}
          </span>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={8} collisionPadding={12} className="z-[100]">
          <Menu.Popup aria-label={t`Voice`} className={menuPopup}>
            <FolioGroup value={value} pick={pick} />
            <DeviceGroup voices={readAloud.voices} showAddKey={cloud === 'no-key'} value={value} pick={pick} />
            <ElevenLabsGroup
              cloud={cloud}
              cloudModel={readAloud.cloudModel}
              value={value}
              pick={pick}
              onRetry={readAloud.retryCloudVoices}
            />
            <KeyGroup
              label="OpenAI"
              testId="voice-group-openai"
              voices={openai}
              note={t`Online: sent to OpenAI on your key, and billed by OpenAI`}
              value={value}
              pick={pick}
            />
            <KeyGroup
              label={t`Your endpoint`}
              testId="voice-group-endpoint"
              voices={endpoint}
              note={host ? t`Online: sent to ${host}` : t`Online: sent to your endpoint`}
              value={value}
              pick={pick}
            />
            {signedIn && (
              <p className={note}>
                <Trans>
                  If a voice gets a word wrong, fix it in{' '}
                  <Menu.LinkItem
                    closeOnClick
                    render={<Link to="/account/pronunciation" />}
                    data-testid="voice-pronunciation"
                    className={noteLink}
                  >
                    Pronunciation
                  </Menu.LinkItem>
                  .
                </Trans>
              </p>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
