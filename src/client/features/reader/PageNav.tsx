import { ChevronLeft, ChevronRight, Share2 } from 'lucide-react'
import { useId } from 'react'
import { AppLink, isPlainClick } from '~/client/components/AppLink'
import { cn } from '~/client/lib/cn'
import { useMediaQuery } from '~/client/lib/use-media-query'
import type { TextDirection } from '~/shared/content/direction'
import type { NavTarget } from '~/shared/content/navigation'
import type { ReaderView } from '~/shared/content/reader-view'
import { type Direction, type Turn, turnFor } from './Page'
import type { ProgressMode } from './prefs'
import { nextProgress, progressLabel } from './progress-label'

/**
 * The classes that show a chapter's dots once the bar's row has room for them all, by how many there are, or null past
 * 22, which never fit. Each dot is a 24 px square to tap (WCAG 2.5.8). The row's content box needs 516 px besides: the
 * page label (148 px), Share (72), the gaps (48), and 124 px for each page link, which the dots and label never squeeze
 * past, as the links shrink first. The row is the bar's width, which the Contents rail and Ask narrow.
 */
function dotsShownFrom(count: number): string | null {
  if (count <= 6) return '@min-[660px]:flex'
  if (count <= 10) return '@min-[760px]:flex'
  if (count <= 14) return '@min-[860px]:flex'
  if (count <= 18) return '@min-[950px]:flex'
  if (count <= 22) return '@min-[1044px]:flex'
  return null
}

function navLabel(target: NavTarget, direction: Direction): string {
  if (target.kind === 'start') return 'Start of book'
  if (target.kind === 'end') return 'End of book'
  if (target.kind === 'chapter') return target.title
  return direction === 'prev' ? 'Previous page' : 'Next page'
}

export function BottomBar({
  view,
  goTo,
  onShare,
  progressMode,
  wordsPerMinute,
  onProgressMode,
}: {
  view: ReaderView
  goTo: (t: NavTarget, d: Turn) => void
  onShare: () => void
  progressMode: ProgressMode
  /** The reader's speed on this device, or null before mount, when time left shows the page instead. */
  wordsPerMinute: number | null
  onProgressMode: (mode: ProgressMode) => void
}) {
  const { prev, next, progress, dots } = view.nav
  /** The way the book's pages go: in a right-to-left book next is on the left, page 1's dot on the right. */
  const progression = view.book.direction
  const ratio = progress.position / progress.total
  const label = progressLabel(view, progressMode, wordsPerMinute)
  /** Tailwind's `sm` width. Measured here rather than in CSS: the book's time only exists after mount anyway. */
  const wide = useMediaQuery('(min-width: 640px)')
  const hintId = useId()

  return (
    <nav
      aria-label="Page navigation"
      data-chrome
      className="fixed right-0 left-0 z-40 h-[60px] border-t border-r-line bg-r-page/92 backdrop-blur-[14px] min-[900px]:rail-shown:left-[288px] min-[900px]:ask-open:right-[380px]"
      style={{ bottom: 'var(--player-h)' }}
    >
      <div
        role="progressbar"
        data-testid="reader-progress"
        aria-label="Progress in book"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.position}
        dir={progression}
        className="absolute inset-x-0 -top-px h-[3px] bg-r-line/60"
      >
        <div
          className="h-full bg-r-accent transition-[width] duration-500 ease-out forced-colors:bg-[Highlight] forced-colors:forced-color-adjust-none"
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
      {/** Laid out the way the pages go, so a screen reader still meets previous, then next, in any book. */}
      <div
        data-testid="reader-page-row"
        dir={progression}
        className="@container mx-auto flex h-full max-w-[1100px] items-center justify-between gap-2 px-3 md:px-6"
      >
        <PageLink target={prev} direction="prev" goTo={goTo} progression={progression} />
        {/** The interface is in English, so its label and Share stay left to right; only the dots follow the pages. */}
        {/** It keeps its width, and the page links on either side shrink, as their titles truncate. */}
        <div dir="ltr" className="flex shrink-0 items-center gap-4">
          <p aria-live="polite" className="text-[13px] whitespace-nowrap text-r-muted tabular">
            <button
              type="button"
              data-testid="reader-progress-mode"
              aria-describedby={hintId}
              onClick={() => onProgressMode(nextProgress(progressMode))}
              className="rounded-md px-1.5 py-1 transition hover:text-r-ink"
            >
              <span data-testid="reader-page-label">
                <span className="sr-only">{view.chapterTitle}. </span>
                {label.text}
              </span>
              {wide && label.wide && <span> · {label.wide}</span>}
            </button>
          </p>
          <span id={hintId} hidden>
            Changes what progress shows: the page, the percentage or the time left
          </span>
          {dots.length > 1 && dotsShownFrom(dots.length) && (
            <ol
              dir={progression}
              data-testid="reader-page-dots"
              className={cn('hidden items-center', dotsShownFrom(dots.length))}
              aria-label="Pages in this chapter"
            >
              {dots.map((dot, i) => (
                <li key={dot.href}>
                  <AppLink
                    href={dot.href}
                    data-testid="reader-page-dot"
                    data-key={dot.href}
                    preload={false}
                    aria-label={`Page ${i + 1}`}
                    aria-current={dot.current ? 'page' : undefined}
                    className={cn(
                      'box-content block h-1.5 rounded-full bg-clip-content py-[9px] transition-all forced-colors:forced-color-adjust-none',
                      dot.current
                        ? 'w-[18px] px-[3px] bg-r-accent forced-colors:bg-[Highlight]'
                        : 'w-1.5 px-[9px] bg-r-line hover:bg-r-muted forced-colors:bg-[CanvasText]',
                    )}
                  />
                </li>
              ))}
            </ol>
          )}
          <button
            type="button"
            data-testid="reader-share"
            onClick={onShare}
            className="hidden items-center gap-1.5 rounded-full px-2 py-1.5 text-[13px] text-r-muted transition hover:text-r-ink min-[900px]:inline-flex"
          >
            <Share2 className="size-4" aria-hidden />
            Share
          </button>
        </div>
        <PageLink target={next} direction="next" goTo={goTo} progression={progression} />
      </div>
    </nav>
  )
}

/** The chevron pointing out from the side of the bar a link sits on, which the book's direction decides. */
function Chevron({ direction, progression }: { direction: Direction; progression: TextDirection }) {
  const Icon = (direction === 'next') === (progression !== 'rtl') ? ChevronRight : ChevronLeft
  return <Icon className="size-4 shrink-0" aria-hidden />
}

function PageLink({
  target,
  direction,
  goTo,
  progression,
}: {
  target: NavTarget
  direction: Direction
  goTo: (t: NavTarget, d: Turn) => void
  progression: TextDirection
}) {
  const content = (
    <>
      {direction === 'prev' && <Chevron direction={direction} progression={progression} />}
      <span className="sr-only truncate sm:not-sr-only">{navLabel(target, direction)}</span>
      {direction === 'next' && <Chevron direction={direction} progression={progression} />}
    </>
  )
  const testId = direction === 'prev' ? 'reader-previous-page' : 'reader-next-page'
  const cls = cn(
    'flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-[13.5px] transition sm:max-w-[30%]',
    direction === 'next' ? 'sm:justify-end' : 'sm:justify-start',
  )
  if (target.kind === 'start' || target.kind === 'end') {
    return (
      <span data-testid={testId} className={cn(cls, 'cursor-default text-r-muted opacity-40')} aria-disabled="true">
        {content}
      </span>
    )
  }
  return (
    <AppLink
      href={target.href}
      data-testid={testId}
      preload={false}
      rel={direction}
      onClick={(e) => {
        if (isPlainClick(e)) {
          e.preventDefault()
          goTo(target, turnFor(direction))
        }
      }}
      className={cn(cls, 'text-r-muted hover:text-r-ink')}
    >
      {content}
    </AppLink>
  )
}

export function SideArrows({ view, turnPage }: { view: ReaderView; turnPage: (direction: Direction) => void }) {
  const cls =
    'fixed top-1/2 z-30 hidden size-14 -translate-y-1/2 place-items-center rounded-full border border-r-line bg-r-paper/70 text-r-ink shadow-sm backdrop-blur-md transition hover:border-r-accent/50 hover:bg-r-paper disabled:pointer-events-none disabled:opacity-0 min-[1280px]:grid min-[1000px]:rail-hidden:grid min-[1000px]:fullscreen:grid min-[900px]:ask-open:hidden! scroll-mode:hidden!'
  const { prev, next } = view.nav
  /** The left arrow clears the Contents rail beside the page; in a right-to-left book it is the next one. */
  const leftSide = 'left-[calc(288px+20px)] rail-hidden:left-5 fullscreen:left-5'
  const rtl = view.book.direction === 'rtl'
  return (
    <>
      <button
        type="button"
        data-testid="reader-previous-arrow"
        aria-label={navLabel(prev, 'prev')}
        disabled={prev.kind === 'start'}
        onClick={() => turnPage('prev')}
        className={cn(cls, rtl ? 'right-5' : leftSide)}
      >
        {rtl ? <ChevronRight className="size-6" /> : <ChevronLeft className="size-6" />}
      </button>
      <button
        type="button"
        data-testid="reader-next-arrow"
        aria-label={navLabel(next, 'next')}
        disabled={next.kind === 'end'}
        onClick={() => turnPage('next')}
        className={cn(cls, rtl ? leftSide : 'right-5')}
      >
        {rtl ? <ChevronLeft className="size-6" /> : <ChevronRight className="size-6" />}
      </button>
    </>
  )
}
