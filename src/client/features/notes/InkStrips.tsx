import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { PenLine } from 'lucide-react'
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { bandTop, blockAt, firstTextReached, isPlaced, placeStrip, rangeAt } from '~/client/features/reader/text-blocks'
import type { ReaderView } from '~/shared/content/reader-view'
import type { NoteLinkView } from '~/shared/notes/contract'
import type { NotePage } from '~/shared/notes/format'
import { PAGE_WIDTH } from '~/shared/notes/page'
import { type PageColor, type PageColorChoice, pageShades, resolvePageColor } from '~/shared/notes/palette'
import { STRIP_MIN, stripHeight } from '~/shared/notes/strip'
import { renderPage } from './canvas/render'
import { excerpt } from './NoteLinkLine'
import { type OpenStrip, OpenStripEditor, type StripWriter } from './OpenStrip'
import { paperStyle } from './PageCanvas'
import { thumbnailPage } from './thumbnails'
import { useSiteDark } from './use-site-dark'

/** How much of its paragraph a strip's name quotes. */
const OPENING_CHARS = 40

/** A strip on a page on screen: a note shown in the text, or the one open to write in, which may have no link yet. */
interface PlacedStrip {
  key: string
  path: string
  start: number
  link: NoteLinkView | null
  open: OpenStrip | null
}

/** The element a strip is drawn in: one for as long as the strip shows, wherever in the text it moves. */
function makeHost(): HTMLElement {
  const host = document.createElement('div')
  host.dataset.highlightSkip = ''
  host.dataset.inkStrip = ''
  return host
}

/** Notes the first text below the bars, when the window is scrolled, and answers what scrolls back to it. */
function holdText(roots: Iterable<HTMLElement>): (() => void) | null {
  if (window.scrollY <= 0) return null
  const top = bandTop()
  const inOrder = [...roots].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  for (const root of inOrder) {
    const offset = firstTextReached(root, (box) => box.bottom > top)
    const text = offset === null ? null : rangeAt(root, offset)
    if (!text) continue
    const at = text.getBoundingClientRect().top
    return () => {
      const moved = text.getBoundingClientRect().top - at
      if (Math.abs(moved) >= 1) window.scrollBy(0, moved)
    }
  }
  return null
}

/** Places and updates portal host elements inside the book's text while keeping focus and window scroll anchored. */
function usePlaceStripHosts({
  strips,
  roots,
  views,
  hosts,
}: {
  strips: readonly PlacedStrip[]
  roots: ReadonlyMap<string, HTMLElement>
  views: readonly ReaderView[]
  hosts: Map<string, HTMLElement>
}) {
  useLayoutEffect(
    () => () => {
      for (const host of hosts.values()) host.remove()
    },
    [hosts],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: a page drawn again (`views`) has new text, with no strips in it
  useLayoutEffect(() => {
    const shown = new Map(strips.map((strip) => [strip.key, strip]))
    for (const [key, host] of hosts) {
      const strip = shown.get(key)
      if (strip) host.dataset.inkStrip = strip.open ? 'open' : ''
      else {
        host.remove()
        hosts.delete(key)
      }
    }
    const moves = strips.flatMap(({ key, path, start }) => {
      const root = roots.get(path)
      const host = hosts.get(key)
      const block = root && blockAt(root, start)?.element
      return host && block && !isPlaced(block, host) ? [{ block, host }] : []
    })
    if (moves.length === 0) return
    const putBack = holdText(roots.values())
    for (const { block, host } of moves) {
      /** An element that moves loses its focus, which a strip moved by its menu keeps. */
      const focused = document.activeElement
      placeStrip(block, host)
      if (focused instanceof HTMLElement && host.contains(focused)) focused.focus({ preventScroll: true })
    }
    if (!putBack) return
    putBack()
    const frame = window.requestAnimationFrame(putBack)
    return () => window.cancelAnimationFrame(frame)
  }, [strips, roots, views, hosts])
}

/** Moves focus into a newly opened strip, reveals it when opened or moved, and returns focus when it closes. */
function useStripFocusAndReveal({
  open,
  hosts,
  writing,
  returnTo,
  keyOf,
  returned,
  onReveal,
}: {
  open: OpenStrip | null
  hosts: Map<string, HTMLElement>
  writing: RefObject<HTMLDivElement | null>
  returnTo: { noteId: string | null } | null
  keyOf: (noteId: string) => string
  returned: () => void
  onReveal: (strip: HTMLElement, why: 'opened' | 'grown') => void
}) {
  const openKey = open?.key ?? null
  useEffect(() => {
    if (openKey !== null) writing.current?.focus({ preventScroll: true })
  }, [openKey, writing])
  const reveal = useEffectEvent(onReveal)
  const openPlace = open && `${open.path} ${open.start}`
  // biome-ignore lint/correctness/useExhaustiveDependencies: a strip comes into view as it opens and each time it moves (`openPlace`)
  useEffect(() => {
    const host = openKey === null ? undefined : hosts.get(openKey)
    if (host?.isConnected) reveal(host, 'opened')
  }, [openKey, openPlace, hosts])
  useEffect(() => {
    if (returnTo === null) return
    const host = returnTo.noteId === null ? undefined : hosts.get(keyOf(returnTo.noteId))
    const button = host?.querySelector<HTMLElement>('[data-ink-strip-write]')
    ;(button ?? document.getElementById('reader-content'))?.focus({ preventScroll: true })
    returned()
  }, [returnTo, hosts, keyOf, returned])
}

/**
 * The reader's handwritten notes that show in the text of the pages on screen, each in a strip of paper below its
 * paragraph, which the text moves down to make room for, and the one open to write in. It is rendered beside the pages,
 * not in them: each strip is an element of its own, put into the page's text and drawn into with a portal, so a page's
 * HTML stays the server's, and the page's swipes and taps, which React hands to a portal's parents, never come from a
 * strip. As two columns turn on or off the page mounts again, and its strips' elements move to it, so an open editor
 * keeps its undo history.
 *
 * A strip has its full height before the browser paints, from the height kept with its link, and before the Reader
 * counts the page's spreads. When strips come into text the reader has scrolled, as once the links load, the window
 * scrolls by what they moved it.
 */
export function InkStrips({
  links,
  roots,
  views,
  pageColor: pageColorChoice,
  bookTitle,
  writer,
  canWrite,
  openBeside,
  onOpenNote,
  onReveal,
  onStayed,
}: {
  /** The notes attached to the book; those not shown in the text, or on pages not on screen, are left out. */
  links: readonly NoteLinkView[]
  /** The text of each page on screen, by its address. */
  roots: ReadonlyMap<string, HTMLElement>
  /** The pages on screen: a page whose HTML was drawn again has lost its strips, which are put back. */
  views: readonly ReaderView[]
  pageColor: PageColorChoice
  bookTitle: string
  /** The strip open to write in, and what opens and closes it. */
  writer: StripWriter
  /** Whether a closed strip offers Write, which needs the connection. */
  canWrite: boolean
  /** The note open in the panel beside the page: it is never open twice, so its strip has no Write. */
  openBeside: string | null
  /** A click on a strip's link to its note, which the Reader may open beside the page. */
  onOpenNote: (id: string, event: MouseEvent) => void
  /** Brings a strip into view: one just opened or moved, or one that has grown. */
  onReveal: (strip: HTMLElement, why: 'opened' | 'grown') => void
  /** The reader stayed on the page rather than lose changes that couldn't be saved. */
  onStayed: () => void
}) {
  const pageColor = resolvePageColor(pageColorChoice, useSiteDark())
  const { open, keyOf, isDeleted, returnTo, returned } = writer
  const strips = useMemo(() => {
    const placed = links.flatMap((link): PlacedStrip[] => {
      const { strip, place } = link
      if (!strip || !place || link.noteId === open?.noteId || isDeleted(link.noteId)) return []
      return [{ key: keyOf(link.noteId), path: place.pageHref, start: strip.start, link, open: null }]
    })
    if (open) {
      const link = links.find((one) => one.noteId === open.noteId) ?? null
      placed.push({ key: open.key, path: open.path, start: open.start, link, open })
    }
    return placed.filter((strip) => roots.has(strip.path))
  }, [links, roots, open, keyOf, isDeleted])
  const [hosts] = useState(() => new Map<string, HTMLElement>())
  const hostOf = (key: string) => {
    const host = hosts.get(key) ?? makeHost()
    hosts.set(key, host)
    return host
  }
  const writing = useRef<HTMLDivElement>(null)

  usePlaceStripHosts({ strips, roots, views, hosts })
  useStripFocusAndReveal({ open, hosts, writing, returnTo, keyOf, returned, onReveal })

  return strips.map(({ key, path, start, link, open: opened }) => {
    const host = hostOf(key)
    const ink = link?.strip && (
      <StripInk
        link={link}
        height={link.strip.height}
        pageColor={pageColor}
        draft={writer.draftOf(link.noteId)}
        takesInk={() => writer.takesInk(link.noteId, link.revision)}
      />
    )
    return createPortal(
      opened ? (
        <OpenStripEditor
          key="open"
          strip={opened}
          writer={writer}
          bookTitle={bookTitle}
          waiting={
            ink ?? (
              <div className="ink-strip-paper" style={{ ...paperStyle(STRIP_MIN), background: paperOf(pageColor) }} />
            )
          }
          groupRef={writing}
          staysOpen={(pathname) => roots.has(pathname)}
          onStayed={onStayed}
          onLaidOut={(grown) => onReveal(host, grown ? 'grown' : 'opened')}
        />
      ) : (
        link?.strip && (
          <ClosedStrip
            key="closed"
            link={link}
            text={link.strip.text}
            ink={ink}
            onOpenNote={onOpenNote}
            onWrite={
              canWrite && openBeside !== link.noteId ? () => writer.write(link.noteId, { path, start }) : undefined
            }
          />
        )
      ),
      host,
      key,
    )
  })
}

const paperOf = (pageColor: PageColor) => pageShades(pageColor).paper

/**
 * A note shown in the text: its first page's ink on the note's own paper, cropped below it, with Write, which opens it
 * where it is, and a link to the note. A screen reader is told which paragraph it follows, and its text.
 */
function ClosedStrip({
  link,
  text,
  ink,
  onOpenNote,
  onWrite,
}: {
  link: NoteLinkView
  /** The text of the note's first page, or null. */
  text: string | null
  ink: ReactNode
  onOpenNote: (id: string, event: MouseEvent) => void
  /** Opens it to write in; without it, it isn't offered. */
  onWrite?: () => void
}) {
  const { t, i18n } = useLingui()
  const textId = useId()
  const opening = excerpt(link.passage, OPENING_CHARS)
  const button =
    'inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-r-muted underline-offset-2 hover:text-r-ink hover:underline'
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form's, and this is a drawing with its link
    <div
      role="group"
      lang={i18n.locale}
      aria-label={t`Handwriting after “${opening}”`}
      aria-describedby={text === null ? undefined : textId}
      className="overflow-hidden rounded-md border border-r-line bg-r-paper"
      data-testid="ink-strip"
      data-key={link.noteId}
    >
      {ink}
      {text !== null && (
        <p id={textId} hidden>
          <Trans>Text: {text}</Trans>
        </p>
      )}
      <div className="flex h-11 items-center justify-end gap-1 px-1">
        {onWrite && (
          <button type="button" onClick={onWrite} className={button} data-ink-strip-write data-testid="ink-strip-write">
            <PenLine className="size-4" aria-hidden />
            {t`Write`}
          </button>
        )}
        <Link
          to="/account/notes/$id"
          params={{ id: link.noteId }}
          onClick={(event) => onOpenNote(link.noteId, event)}
          className={button}
          data-testid="ink-strip-open"
        >
          {t`Open the note`}
        </Link>
      </div>
    </div>
  )
}

/**
 * The top of a note's first page, as wide as the text. The ink is fetched once the strip is near the screen, once a
 * revision; until then, and when it can't be, the paper is as tall as the server said, and empty. A failed fetch is
 * tried again when the links next load, which makes a new `link`. A note just written in shows as it was left, its
 * `draft`, until the ink of its new revision arrives.
 */
function StripInk({
  link,
  height,
  pageColor,
  draft,
  takesInk,
}: {
  link: NoteLinkView
  height: number
  pageColor: PageColor
  draft: NotePage | null
  /** Whether the ink that has arrived is to show, rather than a later draft. */
  takesInk: () => boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [page, setPage] = useState(draft)
  const isWanted = useEffectEvent(takesInk)
  const [width, setWidth] = useState(0)
  /** The server may have kept an older height, from a save the release before strips made; the ink's own is true. */
  const shown = page ? stripHeight(page) : height

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let current = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void thumbnailPage(link.noteId, link.revision).then((read) => {
          if (current && read && isWanted()) setPage(read)
        })
      },
      { rootMargin: '100% 0px' },
    )
    observer.observe(canvas)
    return () => {
      current = false
      observer.disconnect()
    }
  }, [link])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const measure = () => setWidth(canvas.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !page || width === 0) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round((width * ratio * shown) / PAGE_WIDTH)
    renderPage(context, page, { pageColor, scale: canvas.width / PAGE_WIDTH })
  }, [page, pageColor, width, shown])

  return (
    <canvas
      ref={canvasRef}
      className="ink-strip-paper"
      style={paperStyle(shown)}
      aria-hidden
      data-testid="ink-strip-ink"
      data-strokes={page?.strokes.length}
    />
  )
}
