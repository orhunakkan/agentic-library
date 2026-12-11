import { useLingui } from '@lingui/react/macro'
import { Highlighter } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { useSignedIn } from '~/client/features/bookmarks/use-audio-bookmarks'
import {
  ALREADY_HIGHLIGHTED,
  hasList,
  highlightedText,
  highlightSentence,
  subscribeLists,
} from '~/client/features/highlights/live-lists'
import { isMemorySpeechKey } from '~/client/features/read-aloud/memory-speech'
import { cn } from '~/client/lib/cn'
import { useOnline } from '~/client/lib/use-online'
import { sentenceOf } from './now-playing'
import { dockButton, pill } from './PlayerFrames'
import { usePlayer } from './player-context'

/** Disabled looks as the player's other disabled buttons do, and stays focusable so its title can say why. */
const disabledLook = 'aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent'

/**
 * Keeps the sentence read aloud is speaking, or is paused on, as a highlight of the book or article. Signed in, or
 * offline with the reader's list of the account's highlights open; never for a repository file, whose highlights are
 * kept elsewhere, or for the daily review, whose passages are highlights already.
 */
export function HighlightSentenceButton({ variant }: { variant: 'dock' | 'sheet' }) {
  const { t } = useLingui()
  const { now } = usePlayer()
  const signedIn = useSignedIn()
  const online = useOnline()
  const toast = useToast()
  const book = now.source === 'read-aloud' ? now.book.slug : null
  const listOpen = useSyncExternalStore(
    subscribeLists,
    () => book !== null && hasList(book),
    () => false,
  )
  /** Offline the root knows no viewer; a registered list means the reader holds this account's highlights. */
  if (!(signedIn || listOpen) || book === null || isMemorySpeechKey(book)) return null

  const sentence = sentenceOf(now)
  const label = t`Highlight this sentence`
  const why = !sentence
    ? t`Nothing to highlight yet`
    : !online && !listOpen
      ? t`Open the book in the reader to highlight offline`
      : null
  const press = () => {
    if (!sentence || why) return
    const outcome = highlightSentence(sentence, (message) => toast(t(message)))
    toast(t(outcome === 'duplicate' ? ALREADY_HIGHLIGHTED : highlightedText(sentence.text)))
  }
  const shared = {
    type: 'button' as const,
    onClick: press,
    'aria-label': label,
    'aria-disabled': why ? true : undefined,
    'data-testid': 'player-highlight-sentence',
  }
  if (variant === 'dock') {
    return (
      <button {...shared} title={why ?? label} className={cn(dockButton, disabledLook)}>
        <Highlighter className="size-5" aria-hidden />
      </button>
    )
  }
  return (
    <button {...shared} title={why ?? undefined} className={cn(pill, disabledLook)}>
      <Highlighter className="size-4" aria-hidden />
      {t`Highlight`}
    </button>
  )
}
