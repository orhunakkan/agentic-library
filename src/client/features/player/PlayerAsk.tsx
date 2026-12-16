import { useLingui } from '@lingui/react/macro'
import { useRouterState } from '@tanstack/react-router'
import { MessagesSquare } from 'lucide-react'
import { type ComponentType, type RefObject, useEffect, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { useSignedIn } from '~/client/features/bookmarks/use-audio-bookmarks'
import { cn } from '~/client/lib/cn'
import { useOnline } from '~/client/lib/use-online'
import { parseBookSlug } from '~/shared/content/book-slug'
import type { PlayerAskSheetProps } from './PlayerAskSheet'
import { disabledLook, dockButton, pill } from './PlayerFrames'
import { usePlayer } from './player-context'

/** The id of the reader's own audiobook in the player; null for one of the library's, whose text has Ask itself. */
export function useOwnAudiobook(): string | null {
  const { book } = usePlayer()
  const parsed = book && parseBookSlug(book.slug)
  return parsed?.kind === 'private' ? parsed.id : null
}

/**
 * Opens Ask at the moment being heard, for the reader's own audiobooks while signed in. Offline it stays, to say why
 * it can't. `onOpen` is given the button, where focus goes back to.
 */
export function PlayerAskButton({
  variant,
  className,
  onOpen,
}: {
  variant: 'dock' | 'sheet'
  className?: string
  onOpen: (button: HTMLButtonElement) => void
}) {
  const { t } = useLingui()
  const signedIn = useSignedIn()
  const online = useOnline()
  const own = useOwnAudiobook() !== null
  if (!own || !signedIn) return null
  const label = t`Ask this book`
  const why = online ? undefined : t`Ask needs a connection`
  const dock = variant === 'dock'
  return (
    <button
      type="button"
      onClick={(event) => online && onOpen(event.currentTarget)}
      aria-label={label}
      aria-disabled={online ? undefined : true}
      aria-haspopup="dialog"
      title={why ?? (dock ? label : undefined)}
      data-testid="player-ask"
      className={cn(dock ? dockButton : pill, disabledLook, className)}
    >
      <MessagesSquare className={dock ? 'size-5' : 'size-4'} aria-hidden />
      {!dock && t`Ask`}
    </button>
  )
}

/**
 * Pauses the audiobook while `open`, and plays on from the same place afterwards, if it was playing and the listener
 * hasn't played, closed or changed the book themselves meanwhile, as they can from the lock screen.
 */
function usePausedWhile(open: boolean) {
  const player = usePlayer()
  const latest = useRef(player)
  latest.current = player
  /** The book to play on, and whether its pause has come through, so a play after that is the listener's own. */
  const held = useRef<{ book: string; paused: boolean } | null>(null)
  useEffect(() => {
    if (!open) return
    const { playing, book, pause, readAloud } = latest.current
    /** An answer the reader behind is speaking stops too: two voices would talk over each other. */
    readAloud.aside.interrupt()
    if (playing && book) {
      held.current = { book: book.slug, paused: false }
      pause()
    }
    return () => {
      const { current } = held
      held.current = null
      if (current && latest.current.book?.slug === current.book) latest.current.resume()
    }
  }, [open])
  const { playing } = player
  useEffect(() => {
    if (!held.current) return
    if (!playing) held.current.paused = true
    else if (held.current.paused) held.current = null
  }, [playing])
}

/**
 * Ask in the audiobook player: it holds the book still, and loads the panel the first time it opens, so pages that
 * only play audio don't carry it. It closes when the reader goes to another page from it.
 */
export function PlayerAsk({
  open,
  opener,
  onClose,
}: {
  open: boolean
  opener: RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const { t } = useLingui()
  const toast = useToast()
  const { setExpanded } = usePlayer()
  const audiobookId = useOwnAudiobook()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const [Sheet, setSheet] = useState<ComponentType<PlayerAskSheetProps> | null>(null)
  const latest = useRef({ t, toast, onClose, open })
  latest.current = { t, toast, onClose, open }
  usePausedWhile(open)

  const wanted = open && !Sheet
  useEffect(() => {
    if (!wanted) return
    let live = true
    import('./PlayerAskSheet')
      .then((module) => live && setSheet(() => module.PlayerAskSheet))
      .catch(() => {
        if (!live) return
        const { t, toast, onClose } = latest.current
        toast(t`Couldn’t open Ask. Try again.`)
        onClose()
      })
    return () => {
      live = false
    }
  }, [wanted])

  const opened = useRef(pathname)
  useEffect(() => {
    if (opened.current === pathname) return
    opened.current = pathname
    if (!latest.current.open) return
    latest.current.onClose()
    setExpanded(false)
  }, [pathname, setExpanded])

  if (!Sheet || !audiobookId) return null
  return <Sheet open={open} audiobookId={audiobookId} opener={opener} onClose={onClose} />
}
