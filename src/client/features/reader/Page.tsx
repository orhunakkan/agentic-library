import { Trans, useLingui } from '@lingui/react/macro'
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react'
import { useCallback, useMemo, useRef } from 'react'
import { RunButtons } from '~/client/features/run-code/RunButtons'
import { getChapterListings } from '~/server/functions'
import type { TextDirection } from '~/shared/content/direction'
import type { ReaderView } from '~/shared/content/reader-view'
import { PagedContent } from './PagedContent'
import { swipeDirection, turnVariants } from './page-turns'
import { dragsSideways, uprightNumbers } from './vertical'

export type Turn = 'forward' | 'back' | 'fade'
export type Direction = 'prev' | 'next'

export const turnFor = (direction: Direction): Turn => (direction === 'next' ? 'forward' : 'back')

/** Where a finger tapped the page, in viewport pixels, and what it tapped. */
export interface PageTap {
  x: number
  y: number
  target: EventTarget | null
}

/** Handles a tap on the page, and answers whether it acted, so the browser sends no click after it. */
export type OnTap = (tap: PageTap) => boolean

export interface PageRoot {
  el: HTMLElement
  path: string
}

export type OnRoot = (root: PageRoot, mounted: boolean) => void

/**
 * How the page is shown a spread at a time, as `useSpread` measures it: two columns `across`, each `column` by `height`
 * pixels, or the screens of vertical text, which follow one another `down`. Null shows the page whole.
 */
export interface SpreadLayout {
  axis: 'across' | 'down'
  column: number
  height: number
}

/**
 * The width and side padding of the page and of the card after it. The reader's margins scale the padding, and the
 * width with it, so the line keeps the length the reader chose.
 */
export const ARTICLE_SIDES =
  'max-w-[calc(var(--reader-measure)+168px*var(--reader-margin)+16px)] px-[calc(20px*var(--reader-margin))] sm:px-[calc(40px*var(--reader-margin))] md:px-[calc(84px*var(--reader-margin))]'

export const ARTICLE_CLASS = `prose-reader relative mx-auto w-full ${ARTICLE_SIDES} bg-r-paper pt-12 pb-12 outline-none md:rounded-[3px] md:border md:border-r-line md:pt-[76px] md:pb-[92px] md:shadow-[0_24px_60px_-34px_rgba(18,28,58,.35)]`

export function Page({
  view,
  turn,
  onFootnote,
  onSwipe,
  onTap,
  areaRef,
  onRoot,
  corner,
  spread: measured = null,
  vertical = false,
}: {
  view: ReaderView
  turn: Turn
  onFootnote: (id: string) => void
  onSwipe: (direction: Direction) => void
  onTap: OnTap
  areaRef: React.Ref<HTMLDivElement>
  onRoot: OnRoot
  corner?: React.ReactNode
  spread?: SpreadLayout | null
  /** Whether the page is set in vertical lines, whose pages turn right to left. */
  vertical?: boolean
}) {
  /** Reduced as the device asks, or always on an e-ink display, as the Reader's MotionConfig says. */
  const reduce = useReducedMotionConfig()
  const progression = vertical ? 'rtl' : view.book.direction
  const touches = useTouchTurns({ onSwipe, onTap, progression })
  /** As vertical text is turned on or off, the last layout is of the other kind until the page is measured again. */
  const spread = measured && (measured.axis === 'down') === vertical ? measured : null

  return (
    <div ref={areaRef} className="px-0 pt-0 md:px-6 md:pt-6 [perspective:2000px]">
      <AnimatePresence mode="wait" custom={turn} initial={false}>
        <motion.article
          key={view.canonicalPath}
          id="reader-content"
          data-testid="reader-page"
          data-key={view.canonicalPath}
          tabIndex={-1}
          lang={view.book.language}
          dir={view.book.direction}
          custom={turn}
          variants={reduce ? REDUCED_VARIANTS : TURN_VARIANTS[progression]}
          initial="enter"
          animate="center"
          exit="exit"
          onTouchStart={touches.onTouchStart}
          onTouchEnd={touches.onTouchEnd}
          className={`${ARTICLE_CLASS} md:mt-12 fullscreen:md:mt-6`}
          data-vertical={vertical ? 'on' : undefined}
          data-spread={spread && !vertical ? 'on' : undefined}
          style={
            spread
              ? ({
                  [vertical ? '--reader-vertical-w' : '--reader-spread-column']: `${spread.column}px`,
                  '--reader-spread-h': `${spread.height}px`,
                } as React.CSSProperties)
              : undefined
          }
        >
          {vertical || spread ? (
            <>
              {corner}
              {/** Until it is measured, and without JavaScript, a strip to scroll sideways, which the keyboard can reach. */}
              <div
                key={vertical ? 'vertical' : 'spread'}
                data-testid={vertical ? 'reader-vertical' : 'reader-spread'}
                className={vertical ? 'reader-vertical' : 'reader-spread'}
                data-measured={vertical && spread ? 'on' : undefined}
                tabIndex={vertical && !spread ? 0 : undefined}
              >
                <PageBody view={view} onFootnote={onFootnote} onRoot={onRoot} vertical={vertical} />
                <div className="reader-spread-end" aria-hidden />
              </div>
            </>
          ) : (
            <PageBody view={view} onFootnote={onFootnote} onRoot={onRoot} corner={corner} />
          )}
        </motion.article>
      </AnimatePresence>
    </div>
  )
}

/** A printed page's number below it, which a screen reader reads as "Page 7". */
function PageNumber({ number }: { number: number }) {
  return (
    <Trans>
      <span className="sr-only">Page </span>
      {number}
    </Trans>
  )
}

export function PageBody({
  view,
  onFootnote,
  onRoot,
  corner,
  vertical = false,
}: {
  view: ReaderView
  onFootnote: (id: string) => void
  onRoot: OnRoot
  corner?: React.ReactNode
  /** Whether the text is set in vertical lines, with its short numbers upright. */
  vertical?: boolean
}) {
  const { t } = useLingui()
  const path = view.canonicalPath
  const chapterNumber = view.chapterIndex + 1
  const pageHtml = view.page.kind === 'chapter' ? view.page.html : ''
  const html = useMemo(() => (vertical ? uprightNumbers(pageHtml) : pageHtml), [vertical, pageHtml])
  const rootRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return
      onRoot({ el, path }, true)
      return () => onRoot({ el, path }, false)
    },
    [onRoot, path],
  )

  return (
    <>
      {corner}
      {view.isChapterStart && (
        <header className="mbe-10 font-sans">
          <p className="eyebrow text-r-accent">{t`Chapter ${chapterNumber}`}</p>
          <h1
            data-testid="reader-chapter-title"
            className="mbs-3 font-reader text-[clamp(28px,1.6em,40px)] leading-[1.15] font-[number:calc(var(--reader-weight)+100)] tracking-[-0.015em] text-balance text-r-ink"
          >
            {view.chapterTitle}
          </h1>
          <div className="mbs-6 block-[2px] inline-16 bg-r-accent" aria-hidden />
        </header>
      )}
      {view.page.kind === 'paged' ? (
        <>
          <PagedContent
            blocks={view.page.blocks}
            footnotes={view.page.footnotes}
            onFootnote={onFootnote}
            highlightRoot={rootRef}
          />
          <p
            data-testid="reader-page-number"
            className="mbs-12 text-center font-sans text-[13px] font-normal tracking-normal text-r-muted tabular [word-spacing:normal]"
          >
            <PageNumber number={view.page.pageNumber} />
          </p>
        </>
      ) : (
        <>
          {/* biome-ignore lint/security/noDangerouslySetInnerHtml: chapter HTML is sanitised at import time (scripts/ingest). */}
          <div ref={rootRef} data-highlight-root dangerouslySetInnerHTML={{ __html: html }} />
          <RunButtons
            path={view.canonicalPath}
            html={view.page.html}
            startsChapter={view.isChapterStart}
            listings={(lang) =>
              getChapterListings({ data: { book: view.book.slug, chapter: view.chapterIndex, lang } })
            }
          />
        </>
      )}
    </>
  )
}

const TURN_VARIANTS = { ltr: turnVariants('ltr'), rtl: turnVariants('rtl') }

const REDUCED_VARIANTS = {
  enter: () => ({ opacity: 0 }),
  center: { opacity: 1, transition: { duration: 0.12 } },
  exit: () => ({ opacity: 0, transition: { duration: 0.08 } }),
}

/** A touch that moves less than this many pixels either way is a tap. */
const TAP_SLOP = 10
/** A tap ends within this many milliseconds; a longer press is the start of selecting a word. */
const TAP_MS = 500
/** Minimum horizontal travel in pixels for a touch gesture to count as a page-turn swipe. */
const SWIPE_MIN_PX = 64
/** Minimum ratio of horizontal to vertical travel for a swipe, so diagonal scrolls don't turn pages. */
const SWIPE_RATIO = 1.5
/** A swipe completes within this many milliseconds; slower drags are ignored. */
const SWIPE_MAX_MS = 800

/**
 * Turns on touch: a quick horizontal swipe turns a whole page, forward when pushed against the way the book's lines
 * run (see swipeDirection), and a tap is handed to `onTap`. Only touch makes a tap, so a mouse click on the page never
 * moves it. When `onTap` acts, the browser is kept from sending a click after it.
 */
function useTouchTurns({
  onSwipe,
  onTap,
  progression,
}: {
  onSwipe: (direction: Direction) => void
  onTap: OnTap
  progression: TextDirection
}) {
  const touch = useRef<{ x: number; y: number; at: number } | null>(null)
  return {
    onTouchStart: (event: React.TouchEvent) => {
      const startTouch = event.touches[0]
      touch.current = startTouch ? { x: startTouch.clientX, y: startTouch.clientY, at: Date.now() } : null
    },
    onTouchEnd: (event: React.TouchEvent) => {
      const start = touch.current
      const endTouch = event.changedTouches[0]
      touch.current = null
      if (!start || !endTouch) return
      const dx = endTouch.clientX - start.x
      const dy = endTouch.clientY - start.y
      const elapsed = Date.now() - start.at
      if (Math.abs(dx) < TAP_SLOP && Math.abs(dy) < TAP_SLOP && elapsed <= TAP_MS) {
        if (onTap({ x: endTouch.clientX, y: endTouch.clientY, target: event.target })) event.preventDefault()
        return
      }
      if (window.getSelection()?.toString() || dragsSideways(event.target)) return
      if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) >= SWIPE_RATIO * Math.abs(dy) && elapsed <= SWIPE_MAX_MS)
        onSwipe(swipeDirection(dx, progression))
    },
  }
}
