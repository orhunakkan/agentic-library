import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Link, useRouterState } from '@tanstack/react-router'
import { Pencil, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  type AudioBookmarkItem,
  type AudioBookmarksApi,
  useAudioBookmarks,
} from '~/client/features/bookmarks/use-audio-bookmarks'
import { focusIsFree, NoteEditor } from '~/client/features/highlights/NoteEditor'
import { formatClock } from '~/client/lib/format'
import { pageLabelText } from '~/client/lib/page-label'
import { bookmarkKind } from './now-playing'
import { usePlayer } from './PlayerProvider'

const SECTION_MARGIN = 24
const SLIDE_MS = 450

/** Where a bookmark is: its page's label for read aloud, or its chapter and time in an audiobook. */
function momentLabel(item: AudioBookmarkItem, i18n: I18n): string | null {
  if (item.kind === 'voice') return item.place ? pageLabelText(i18n, item.place.label) : null
  if (!item.episode) return null
  const { number } = item.episode
  const time = formatClock(item.positionMs)
  return i18n._(msg`Chapter ${number} · ${time}`)
}

const isFound = (item: AudioBookmarkItem) => (item.kind === 'voice' ? item.place : item.episode) != null

export function ListeningBookmarks({ book }: { book: string }) {
  const api = useAudioBookmarks(book)
  const player = usePlayer()
  const id = useId()
  const section = useRef<HTMLElement>(null)
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  const { t } = useLingui()
  const { focusBookmarks, setFocusBookmarks } = player
  const reveals = useRef<number[]>([])
  useEffect(
    () => () => {
      for (const timer of reveals.current) window.clearTimeout(timer)
    },
    [],
  )
  useEffect(() => {
    if (!focusBookmarks) return
    setFocusBookmarks(false)
    const reveal = () => {
      const el = section.current
      const sheet = el?.closest<HTMLElement>('[role="dialog"]')
      if (el && sheet)
        sheet.scrollTop += el.getBoundingClientRect().top - sheet.getBoundingClientRect().top - SECTION_MARGIN
    }
    reveals.current = [window.setTimeout(reveal, 0), window.setTimeout(reveal, SLIDE_MS)]
  }, [focusBookmarks, setFocusBookmarks])

  const kind = bookmarkKind(player.now)
  const mine = api.items.filter((b) => b.kind === kind)

  return (
    <section
      ref={section}
      aria-labelledby={`${id}-title`}
      className="mt-8 border-t border-line pt-6"
      data-testid="player-bookmarks"
    >
      <h2 id={`${id}-title`} className="font-display text-[16px] font-semibold text-ink">
        {t`Bookmarks in this book`}
      </h2>
      <BookmarksBody api={api} mine={mine} pathname={pathname} onSignIn={() => player.setExpanded(false)} />
    </section>
  )
}

const MESSAGE = 'mt-3 text-[14.5px] leading-relaxed text-muted'

function BookmarksBody({
  api,
  mine,
  pathname,
  onSignIn,
}: {
  api: AudioBookmarksApi
  mine: AudioBookmarkItem[]
  pathname: string
  onSignIn: () => void
}) {
  const { t } = useLingui()
  if (api.state === 'signed_out')
    return (
      <div className="mt-3 space-y-3 text-[14.5px]">
        <p className="text-body" data-testid="player-bookmarks-signed-out">
          {t`Sign in to bookmark moments.`}
        </p>
        <Link
          to="/login"
          search={{ next: pathname }}
          onClick={onSignIn}
          data-testid="player-bookmarks-sign-in"
          className="inline-flex h-11 items-center rounded-full bg-accent-fill px-5 text-[14.5px] font-semibold text-on-accent transition hover:brightness-105"
        >
          {t`Sign in`}
        </Link>
      </div>
    )
  if (api.state === 'loading' && mine.length === 0)
    return (
      <p className={MESSAGE} data-testid="player-bookmarks-loading">
        {t`Loading your bookmarks…`}
      </p>
    )
  if (api.state === 'unavailable' && mine.length === 0)
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[14.5px]">
        <p className="text-body" data-testid="player-bookmarks-error">
          {t`Your bookmarks couldn’t be loaded.`}
        </p>
        <button
          type="button"
          onClick={api.retry}
          data-testid="player-bookmarks-retry"
          className="inline-flex h-11 items-center rounded-full border border-line px-4 font-medium text-ink transition hover:bg-panel"
        >
          {t`Retry`}
        </button>
      </div>
    )
  if (mine.length === 0)
    return (
      <p className={MESSAGE} data-testid="player-bookmarks-empty">
        {t`No bookmarks yet. Press Bookmark to mark a moment.`}
      </p>
    )

  const found = mine.filter(isFound)
  const missing = mine.filter((b) => !isFound(b))
  return (
    <>
      {found.length > 0 && (
        <ul className="mt-3 space-y-2">
          {found.map((item) => (
            <Row key={item.key} item={item} api={api} />
          ))}
        </ul>
      )}
      {missing.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-[13.5px] font-semibold text-ink">{t`No longer found`}</h3>
          <ul className="space-y-2">
            {missing.map((item) => (
              <Row key={item.key} item={item} api={api} />
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

const iconButton =
  'grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-panel hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent'

function bookmarkSubtitle(item: AudioBookmarkItem): string | null {
  if (item.kind === 'voice') return item.opening ? `${item.opening}…` : null
  return item.episode?.title ?? null
}

function BookmarkSummary({
  item,
  label,
  onPlay,
}: {
  item: AudioBookmarkItem
  label: string | null
  onPlay: () => void
}) {
  const { t } = useLingui()
  if (!label) {
    return (
      <div className="min-w-0 flex-1 px-2 py-1">
        <span className="block line-clamp-2 text-[14px] leading-snug text-body">
          {item.kind === 'voice' ? `${item.opening}…` : t`Episode removed`}
        </span>
        <p className="mt-1 text-[13px] text-muted" data-testid="player-bookmark-missing" data-key={item.key}>
          {t`This part of the book changed, so the bookmark can’t play it.`}
        </p>
      </div>
    )
  }
  const subtitle = bookmarkSubtitle(item)
  return (
    <button
      type="button"
      onClick={onPlay}
      disabled={item.pending}
      data-testid="player-bookmark-play"
      data-key={item.key}
      className="block min-h-11 min-w-0 flex-1 rounded-xl px-2 py-1 text-left transition hover:bg-panel disabled:opacity-70"
    >
      <span className="block text-[13px] font-semibold text-muted tabular">{label}</span>
      {subtitle !== null && <span className="mt-0.5 line-clamp-2 text-[14px] leading-snug text-body">{subtitle}</span>}
    </button>
  )
}

function BookmarkNote({
  note,
  editing,
  onSave,
  onCancel,
}: {
  note: string | null | undefined
  editing: boolean
  onSave: (note: string) => Promise<boolean>
  onCancel: () => void
}) {
  const { t } = useLingui()
  if (editing) {
    return (
      <div className="px-2 pb-1.5">
        <NoteEditor initial={note ?? ''} look="page" autoFocus onSave={onSave} onCancel={onCancel} />
      </div>
    )
  }
  if (!note) return null
  return (
    <p
      className="mx-2 mt-0.5 mb-1.5 line-clamp-3 text-[14px] leading-snug whitespace-pre-line text-ink [overflow-wrap:anywhere]"
      data-testid="player-bookmark-note"
    >
      <span className="sr-only">{t`Note:`} </span>
      {note}
    </p>
  )
}

function Row({ item, api }: { item: AudioBookmarkItem; api: AudioBookmarksApi }) {
  const { t, i18n } = useLingui()
  const player = usePlayer()
  const label = momentLabel(item, i18n)
  const [editing, setEditing] = useState(false)
  const pencil = useRef<HTMLButtonElement>(null)
  const row = useRef<HTMLLIElement>(null)
  /** Counts the editors closed, so a note saved late closes the editor it was sent from and not one opened since. */
  const closed = useRef(0)
  /** Focus goes back to the pencil, unless the reader has moved on to something outside this row. */
  const closeEditor = () => {
    closed.current++
    if (focusIsFree(row.current)) pencil.current?.focus()
    setEditing(false)
  }
  const saveNote = async (note: string) => {
    const sentFrom = closed.current
    const kept = await api.setNote(item.key, note)
    if (kept && closed.current === sentFrom) closeEditor()
    return kept
  }
  const addLabel = label ? t`Add note, ${label}` : t`Add note`
  const editLabel = label ? t`Edit note, ${label}` : t`Edit note`
  return (
    <li
      ref={row}
      className="rounded-2xl border border-line bg-surface py-1.5 pr-1 pl-1.5"
      data-testid="player-bookmark"
      data-key={item.key}
    >
      <div className="flex items-start gap-1">
        <BookmarkSummary item={item} label={label} onPlay={() => player.playBookmark(item)} />
        <button
          ref={pencil}
          type="button"
          onClick={() => (editing ? closeEditor() : setEditing(true))}
          disabled={item.pending}
          aria-expanded={editing}
          aria-label={item.note ? editLabel : addLabel}
          title={item.note ? t`Edit note` : t`Add note`}
          data-testid="player-bookmark-note-edit"
          data-key={item.key}
          className={iconButton}
        >
          <Pencil className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => api.remove(item.key)}
          aria-label={label ? t`Remove bookmark, ${label}` : t`Remove bookmark`}
          title={t`Remove bookmark`}
          data-testid="player-bookmark-remove"
          data-key={item.key}
          className={iconButton}
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <BookmarkNote note={item.note} editing={editing} onSave={saveNote} onCancel={closeEditor} />
    </li>
  )
}
