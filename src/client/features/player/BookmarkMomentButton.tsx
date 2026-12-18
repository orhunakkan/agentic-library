import { useLingui } from '@lingui/react/macro'
import { BookmarkPlus } from 'lucide-react'
import { useAudioBookmarks, useSignedIn } from '~/client/features/bookmarks/use-audio-bookmarks'
import { cn } from '~/client/lib/cn'
import { momentOf } from './now-playing'
import { dockButton, pill } from './PlayerFrames'
import { usePlayer } from './PlayerProvider'

/** `className` adds to the button's own classes, as the read-aloud dock hides it at phone widths. */
export function BookmarkMomentButton({
  variant,
  book,
  className,
}: {
  variant: 'dock' | 'sheet'
  book: string
  className?: string
}) {
  const { t } = useLingui()
  const player = usePlayer()
  const signedIn = useSignedIn()
  const bookmarks = useAudioBookmarks(book)
  const moment = momentOf(player.now)
  const press = () => {
    if (!signedIn) {
      player.setFocusBookmarks(true)
      player.setExpanded(true)
      return
    }
    if (moment) bookmarks.add(moment)
  }
  const label = t`Bookmark this moment`
  const dock = variant === 'dock'
  return (
    <button
      type="button"
      onClick={press}
      aria-label={label}
      title={dock ? label : undefined}
      className={cn(dock ? dockButton : pill, className)}
      data-testid="player-bookmark-moment"
    >
      <BookmarkPlus className={dock ? 'size-5' : 'size-4'} aria-hidden />
      {!dock && t`Bookmark`}
    </button>
  )
}
