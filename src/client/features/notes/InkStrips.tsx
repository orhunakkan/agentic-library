import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import {
  type CSSProperties,
  type MouseEvent,
  useEffect,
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
import { type PageColor, type PageColorChoice, resolvePageColor } from '~/shared/notes/palette'
import { stripHeight } from '~/shared/notes/strip'
import { renderPage } from './canvas/render'
import { excerpt } from './NoteLinkLine'
import { thumbnailPage } from './thumbnails'
import { useSiteDark } from './use-site-dark'

/** How much of its paragraph a strip's name quotes. */
const OPENING_CHARS = 40

/** A note shown in a page's text, with the page and the place in its text it is shown below. */
interface PlacedStrip {
  key: string
  path: string
  start: number
  link: NoteLinkView
  strip: NonNullable<NoteLinkView['strip']>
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

/**
 * The reader's handwritten notes that show in the text of the pages on screen, each in a strip of paper below its
 * paragraph, which the text moves down to make room for. It is rendered beside the pages, not in them: each strip is an
 * element of its own, put into the page's text and drawn into with a portal, so a page's HTML stays the server's, and
 * the page's swipes and taps, which React hands to a portal's parents, never come from a strip.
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
  onOpenNote,
}: {
  /** The notes attached to the book; those not shown in the text, or on pages not on screen, are left out. */
  links: readonly NoteLinkView[]
  /** The text of each page on screen, by its address. */
  roots: ReadonlyMap<string, HTMLElement>
  /** The pages on screen: a page whose HTML was drawn again has lost its strips, which are put back. */
  views: readonly ReaderView[]
  pageColor: PageColorChoice
  /** A plain or modified click on a strip's link to its note, which the Reader may open beside the page. */
  onOpenNote: (id: string, event: MouseEvent) => void
}) {
  const pageColor = resolvePageColor(pageColorChoice, useSiteDark())
  const strips = useMemo(
    () =>
      links.flatMap((link): PlacedStrip[] => {
        const { strip, place } = link
        if (!strip || !place || !roots.has(place.pageHref)) return []
        return [{ key: link.noteId, path: place.pageHref, start: strip.start, link, strip }]
      }),
    [links, roots],
  )
  const [hosts] = useState(() => new Map<string, HTMLElement>())
  const hostOf = (key: string) => {
    const host = hosts.get(key) ?? makeHost()
    hosts.set(key, host)
    return host
  }

  useLayoutEffect(
    () => () => {
      for (const host of hosts.values()) host.remove()
    },
    [hosts],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: a page drawn again (`views`) has new text, with no strips in it
  useLayoutEffect(() => {
    const shown = new Set(strips.map((strip) => strip.key))
    for (const [key, host] of hosts) {
      if (shown.has(key)) continue
      host.remove()
      hosts.delete(key)
    }
    const moves = strips.flatMap(({ key, path, start }) => {
      const root = roots.get(path)
      const host = hosts.get(key)
      const block = root && blockAt(root, start)?.element
      return host && block && !isPlaced(block, host) ? [{ block, host }] : []
    })
    if (moves.length === 0) return
    const putBack = holdText(roots.values())
    for (const { block, host } of moves) placeStrip(block, host)
    if (!putBack) return
    putBack()
    const frame = window.requestAnimationFrame(putBack)
    return () => window.cancelAnimationFrame(frame)
  }, [strips, roots, views, hosts])

  return strips.map(({ key, link, strip }) =>
    createPortal(
      <ClosedStrip link={link} strip={strip} pageColor={pageColor} onOpenNote={onOpenNote} />,
      hostOf(key),
      key,
    ),
  )
}

/**
 * A note shown in the text: its first page's ink on the note's own paper, cropped below it, and a link to the note. A
 * screen reader is told which paragraph it follows, and what AI read in it.
 */
function ClosedStrip({
  link,
  strip,
  pageColor,
  onOpenNote,
}: {
  link: NoteLinkView
  strip: NonNullable<NoteLinkView['strip']>
  pageColor: PageColor
  onOpenNote: (id: string, event: MouseEvent) => void
}) {
  const { t, i18n } = useLingui()
  const textId = useId()
  const opening = excerpt(link.passage, OPENING_CHARS)
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form's, and this is a drawing with its link
    <div
      role="group"
      lang={i18n.locale}
      aria-label={t`Handwriting after “${opening}”`}
      aria-describedby={strip.text === null ? undefined : textId}
      className="overflow-hidden rounded-md border border-r-line bg-r-paper"
      data-testid="ink-strip"
      data-key={link.noteId}
    >
      <StripInk link={link} height={strip.height} pageColor={pageColor} />
      {strip.text !== null && (
        <p id={textId} hidden>
          <Trans>AI read: {strip.text}</Trans>
        </p>
      )}
      <div className="flex h-11 items-center justify-end gap-1 px-1">
        <Link
          to="/account/notes/$id"
          params={{ id: link.noteId }}
          onClick={(event) => onOpenNote(link.noteId, event)}
          className="inline-flex h-11 items-center rounded-full px-3 text-[13px] font-medium text-r-muted underline-offset-2 hover:text-r-ink hover:underline"
          data-testid="ink-strip-open"
        >
          {t`Open the note`}
        </Link>
      </div>
    </div>
  )
}

/** How tall a strip's paper is for its width: its page's width over the height shown. */
export const paperStyle = (height: number) => ({ '--ink-strip-height': height }) as CSSProperties

/**
 * The top of a note's first page, as wide as the text. The ink is fetched once the strip is near the screen, once a
 * revision; until then, and when it can't be, the paper is as tall as the server said, and empty. A failed fetch is
 * tried again when the links next load, which makes a new `link`.
 */
function StripInk({ link, height, pageColor }: { link: NoteLinkView; height: number; pageColor: PageColor }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [page, setPage] = useState<NotePage | null>(null)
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
          if (current && read) setPage(read)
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
