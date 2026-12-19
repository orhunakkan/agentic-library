import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { Trash2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { cn } from '~/client/lib/cn'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { NoteListRow } from '~/shared/notes/contract'
import { EMPTY_PAGE, type NotePage } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { PageColor } from '~/shared/notes/palette'
import { renderPage } from './canvas/render'
import { DeleteNote } from './DeleteNote'
import { editedWhen, noteName } from './note-dates'
import { thumbnailPage } from './thumbnails'

/** Draws `page` on a thumbnail canvas at its shown size, sharp on a high-density screen. */
function drawThumbnail(canvas: HTMLCanvasElement, page: NotePage, pageColor: PageColor): void {
  const context = canvas.getContext('2d')
  if (!context) return
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(canvas.clientWidth * ratio)
  canvas.height = Math.round((canvas.clientWidth * ratio * PAGE_HEIGHT) / PAGE_WIDTH)
  renderPage(context, page, { pageColor, scale: canvas.width / PAGE_WIDTH })
}

/**
 * A note's thumbnail: a blank page at once, and the note's first page once it scrolls into view, fetched once a
 * revision and drawn with the editor's renderer, so it matches the page.
 */
export function NoteThumbnail({
  note,
  pageColor,
  className = 'w-full rounded-md',
}: {
  note: { id: string; revision: number }
  pageColor: PageColor
  /** Its width and corners; it is always as tall as A4 for its width. */
  className?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    drawThumbnail(canvas, EMPTY_PAGE, pageColor)
    let current = true
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      void thumbnailPage(note.id, note.revision).then((page) => {
        if (current && page) drawThumbnail(canvas, page, pageColor)
      })
    })
    observer.observe(canvas)
    return () => {
      current = false
      observer.disconnect()
    }
  }, [note.id, note.revision, pageColor])
  return (
    <canvas
      ref={canvasRef}
      className={cn('block aspect-[210/297] shadow-[0_1px_3px_rgb(0_0_0/0.18)]', className)}
      aria-hidden
    />
  )
}

function EditedWhen({ when, updatedAt }: { when: ReturnType<typeof editedWhen>; updatedAt: string }) {
  if (when.kind === 'now') return <Trans>Edited just now</Trans>
  const time = <time dateTime={updatedAt}>{when.text}</time>
  if (when.kind === 'ago') return <Trans>Edited {time}</Trans>
  return <Trans>Edited on {time}</Trans>
}

/** When a note was last edited, the time in a `time` element, and how many pages it holds when that is more than one. */
function EditedLine({ updatedAt, now, pageCount }: { updatedAt: string; now: number; pageCount: number }) {
  const { t, i18n } = useLingui()
  const when = editedWhen(updatedAt, now, intlLocale(i18n.locale))
  const pages = t`${plural(pageCount, { one: '# page', other: '# pages' })}`
  return (
    <>
      <EditedWhen when={when} updatedAt={updatedAt} />
      {pageCount > 1 && ` · ${pages}`}
    </>
  )
}

/**
 * One note in the list: its thumbnail (its first page), its title (or the day it was made), when it was last edited,
 * and how many pages it holds when that is more than one.
 */
export function NoteCard({
  note,
  pageColor,
  now,
  onDeleted,
}: {
  note: NoteListRow
  pageColor: PageColor
  now: number
  onDeleted: () => void
}) {
  const { t, i18n } = useLingui()
  const name = noteName(note, intlLocale(i18n.locale))
  const bookTitle = note.book?.title
  return (
    <li className="relative" data-testid="note-card" data-key={note.id}>
      <Link
        to="/account/notes/$id"
        params={{ id: note.id }}
        className="group block rounded-xl p-2 transition hover:bg-panel/60"
        data-testid="note-card-link"
      >
        <NoteThumbnail note={note} pageColor={pageColor} />
        <span
          className="mt-2 block truncate text-[14.5px] font-medium text-ink group-hover:text-accent"
          suppressHydrationWarning
        >
          {name}
        </span>
        {bookTitle !== undefined && (
          <span className="block truncate text-[13px] text-muted" data-testid="note-card-book">
            <Trans>On {bookTitle}</Trans>
          </span>
        )}
        <span className="block text-[13px] text-muted" suppressHydrationWarning>
          <EditedLine updatedAt={note.updatedAt} now={now} pageCount={note.pageCount} />
        </span>
      </Link>
      <DeleteNote
        id={note.id}
        name={name}
        label={t`Delete ${name}`}
        className="absolute top-3 right-3 inline-flex size-9 items-center justify-center rounded-full border border-line bg-surface text-muted opacity-90 transition hover:text-red-700 dark:hover:text-red-300"
        onDeleted={onDeleted}
      >
        <Trash2 className="size-4" aria-hidden />
      </DeleteNote>
    </li>
  )
}
