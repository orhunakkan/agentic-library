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
import { useNarration } from './narration'
import { narratedSentenceOf, sentenceOf } from './now-playing'
import { disabledLook, dockButton, pill } from './PlayerFrames'
import { usePlayer } from './player-context'

/**
 * Keeps the sentence read aloud is speaking, or is paused on, as a highlight of the book or article, or the one a
 * narrated EPUB's audiobook is at, as a highlight of its ebook; any other audiobook has no such button. Signed in, or
 * offline with the reader's list of the account's highlights open; never for a repository file, whose highlights are
 * kept elsewhere, or for the daily review, whose passages are highlights already. `className` adds to the button's own
 * classes, as the audiobook dock hides it at phone widths.
 */
export function HighlightSentenceButton({ variant, className }: { variant: 'dock' | 'sheet'; className?: string }) {
  const { t } = useLingui()
  const { now } = usePlayer()
  const signedIn = useSignedIn()
  const online = useOnline()
  const toast = useToast()
  const narration = useNarration()
  const book = now.source === 'read-aloud' ? now.book.slug : (narration?.ebook ?? null)
  const listOpen = useSyncExternalStore(
    subscribeLists,
    () => book !== null && hasList(book),
    () => false,
  )
  /** Offline the root knows no viewer; a registered list means the reader holds this account's highlights. */
  if (!(signedIn || listOpen) || book === null || isMemorySpeechKey(book)) return null

  const sentence = narration?.clip ? narratedSentenceOf(narration.clip, narration.ebook) : sentenceOf(now)
  const label = t`Highlight this sentence`
  function disabledReason() {
    if (!sentence) return t`Nothing to highlight yet`
    if (!online && !listOpen) return t`Open the book in the reader to highlight offline`
    return null
  }
  const why = disabledReason()
  const press = () => {
    if (!sentence || why) return
    const outcome = highlightSentence(sentence, (message) => toast(t(message)))
    toast(t(outcome === 'duplicate' ? ALREADY_HIGHLIGHTED : highlightedText(sentence.text)))
  }
  const dock = variant === 'dock'
  return (
    <button
      type="button"
      onClick={press}
      aria-label={label}
      aria-disabled={why ? true : undefined}
      title={why ?? (dock ? label : undefined)}
      data-testid="player-highlight-sentence"
      className={cn(dock ? dockButton : pill, disabledLook, className)}
    >
      <Highlighter className={dock ? 'size-5' : 'size-4'} aria-hidden />
      {!dock && t`Highlight`}
    </button>
  )
}
