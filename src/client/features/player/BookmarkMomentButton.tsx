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
  if (variant === 'dock') {
    return (
      <button
        type="button"
        onClick={press}
        aria-label={t`Bookmark this moment`}
        title={t`Bookmark this moment`}
        className={cn(dockButton, className)}
        data-testid="player-bookmark-moment"
      >
        <BookmarkPlus className="size-5" aria-hidden />
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={press}
      aria-label={t`Bookmark this moment`}
      className={cn(pill, className)}
      data-testid="player-bookmark-moment"
    >
      <BookmarkPlus className="size-4" aria-hidden />
      {t`Bookmark`}
    </button>
  )
}
