import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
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

/** The classes for a chapter's dots: up to how many, the class that shows them, and the one that keeps their row's width. */
interface DotsTier {
  most: number
  show: string
  keep: string
}

/**
 * From which width of the bar's row a chapter's dots all fit, by the label's kind and how many dots there are. Each dot
 * is a 24 px square to tap (WCAG 2.5.8). Besides the dots, the row's content box needs 368 px (Share, the gaps, and 124
 * px for each page link) and the label: 200 px for the page or percentage, 440 for the time left, which also names the
 * book's. Only from there does the middle keep its width, squeezing the links; narrower, it shrinks as before, so the
 * links stay in the bar. Written out in full, as Tailwind finds its classes in the source. The row is the bar's width,
 * which the Contents rail and Ask narrow.
 */
const DOTS_TIERS: Record<'short' | 'time', readonly DotsTier[]> = {
  short: [
    { most: 6, show: '@min-[712px]:flex', keep: '@min-[712px]:shrink-0' },
    { most: 10, show: '@min-[808px]:flex', keep: '@min-[808px]:shrink-0' },
    { most: 14, show: '@min-[904px]:flex', keep: '@min-[904px]:shrink-0' },
    { most: 18, show: '@min-[1000px]:flex', keep: '@min-[1000px]:shrink-0' },
    { most: 20, show: '@min-[1048px]:flex', keep: '@min-[1048px]:shrink-0' },
  ],
  time: [
    { most: 6, show: '@min-[952px]:flex', keep: '@min-[952px]:shrink-0' },
    { most: 10, show: '@min-[1048px]:flex', keep: '@min-[1048px]:shrink-0' },
  ],
}

/** The tier a chapter's dots show in, or null when no bar has room for them all. */
function dotsTier(count: number, mode: ProgressMode): DotsTier | null {
  return DOTS_TIERS[mode === 'time' ? 'time' : 'short'].find((tier) => count <= tier.most) ?? null
}

function navLabel(i18n: I18n, target: NavTarget, direction: Direction): string {
  if (target.kind === 'start') return i18n._(msg`Start of book`)
  if (target.kind === 'end') return i18n._(msg`End of book`)
  if (target.kind === 'chapter') return target.title
  return direction === 'prev' ? i18n._(msg`Previous page`) : i18n._(msg`Next page`)
}

export function BottomBar({
  view,
  progression,
  goTo,
  onShare,
  progressMode,
  wordsPerMinute,
  onProgressMode,
}: {
  view: ReaderView
  /** The way the book's pages go: in a right-to-left or a vertical book next is on the left, page 1's dot on the right. */
  progression: TextDirection
  goTo: (target: NavTarget, turn: Turn) => void
  onShare: () => void
  progressMode: ProgressMode
  /** The reader's speed on this device, or null before mount, when time left shows the page instead. */
  wordsPerMinute: number | null
  onProgressMode: (mode: ProgressMode) => void
}) {
  const { t, i18n } = useLingui()
  const { prev, next, progress, dots } = view.nav
  const ratio = progress.position / progress.total
  const label = progressLabel(i18n, view, progressMode, wordsPerMinute)
  const tier = dotsTier(dots.length, progressMode)
  /** Tailwind's `sm` width. Measured here rather than in CSS: the book's time only exists after mount anyway. */
  const wide = useMediaQuery('(min-width: 640px)')
  const hintId = useId()

  return (
    <nav
      aria-label={t`Page navigation`}
      data-testid="reader-page-nav"
      data-chrome
      className="fixed right-0 left-0 z-40 h-[60px] border-t border-r-line bg-r-page/92 eink:bg-r-page backdrop-blur-[14px] min-[900px]:rail-shown:left-[288px] min-[900px]:ask-open:right-[380px]"
      style={{ bottom: 'var(--player-h)' }}
    >
      <div
        role="progressbar"
        data-testid="reader-progress"
        aria-label={t`Progress in book`}
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.position}
        dir={progression}
        className="absolute inset-x-0 -top-px h-[3px] bg-r-line/60 eink:bg-transparent"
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
        {/** Once its dots show, it keeps its width, and the page links on either side truncate their titles. */}
        <div dir="ltr" className={cn('flex min-w-0 items-center gap-4', tier?.keep)}>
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
            <Trans>Changes what progress shows: the page, the percentage or the time left</Trans>
          </span>
          {dots.length > 1 && tier && <ChapterDots dots={dots} progression={progression} showClass={tier.show} />}
          <button
            type="button"
            data-testid="reader-share"
            onClick={onShare}
            className="hidden items-center gap-1.5 rounded-full px-2 py-1.5 text-[13px] text-r-muted transition hover:text-r-ink min-[900px]:inline-flex"
          >
            <Share2 className="size-4" aria-hidden />
            {t`Share`}
          </button>
        </div>
        <PageLink target={next} direction="next" goTo={goTo} progression={progression} />
      </div>
    </nav>
  )
}

function ChapterDots({
  dots,
  progression,
  showClass,
}: {
  dots: ReaderView['nav']['dots']
  progression: TextDirection
  showClass: string
}) {
  const { t } = useLingui()
  return (
    <ol
      dir={progression}
      data-testid="reader-page-dots"
      className={cn('hidden items-center', showClass)}
      aria-label={t`Pages in this chapter`}
    >
      {dots.map((dot, i) => {
        const number = i + 1
        return (
          <li key={dot.href}>
            <AppLink
              href={dot.href}
              data-testid="reader-page-dot"
              data-key={dot.href}
              preload={false}
              aria-label={t`Page ${number}`}
              aria-current={dot.current ? 'page' : undefined}
              className={cn(
                'box-content block h-1.5 rounded-full bg-clip-content py-[9px] transition-all forced-colors:forced-color-adjust-none',
                dot.current
                  ? 'w-[18px] px-[3px] bg-r-accent forced-colors:bg-[Highlight]'
                  : 'w-1.5 px-[9px] bg-r-line hover:bg-r-muted forced-colors:bg-[CanvasText]',
              )}
            />
          </li>
        )
      })}
    </ol>
  )
}

/** Whether `direction` sits on the left side of the page in a book progressing `progression`. */
function isLeftSide(direction: Direction, progression: TextDirection): boolean {
  return progression === 'rtl' ? direction === 'next' : direction === 'prev'
}

/** The chevron pointing out from the side of the page or bar a control sits on, which the book's direction decides. */
function Chevron({
  direction,
  progression,
  className = 'size-4 shrink-0',
}: {
  direction: Direction
  progression: TextDirection
  className?: string
}) {
  const Icon = isLeftSide(direction, progression) ? ChevronLeft : ChevronRight
  return <Icon className={className} aria-hidden />
}

function PageLink({
  target,
  direction,
  goTo,
  progression,
}: {
  target: NavTarget
  direction: Direction
  goTo: (target: NavTarget, turn: Turn) => void
  progression: TextDirection
}) {
  const { i18n } = useLingui()
  const content = (
    <>
      {direction === 'prev' && <Chevron direction={direction} progression={progression} />}
      <span className="sr-only truncate sm:not-sr-only">{navLabel(i18n, target, direction)}</span>
      {direction === 'next' && <Chevron direction={direction} progression={progression} />}
    </>
  )
  const testId = direction === 'prev' ? 'reader-previous-page' : 'reader-next-page'
  const linkClass = cn(
    'flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-[13.5px] transition sm:max-w-[30%] eink:min-h-12 eink:min-w-12',
    direction === 'next' ? 'sm:justify-end' : 'sm:justify-start',
  )
  if (target.kind === 'start' || target.kind === 'end') {
    return (
      <span
        data-testid={testId}
        className={cn(linkClass, 'cursor-default text-r-muted opacity-40')}
        aria-disabled="true"
      >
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
      onClick={(event) => {
        if (isPlainClick(event)) {
          event.preventDefault()
          goTo(target, turnFor(direction))
        }
      }}
      className={cn(linkClass, 'text-r-muted hover:text-r-ink')}
    >
      {content}
    </AppLink>
  )
}

/** What a side arrow is called while it shows the page's next or previous two columns, rather than another page. */
const NEXT_COLUMNS = msg({ message: 'Next columns', comment: 'A button showing the page’s next two columns of text' })
const PREVIOUS_COLUMNS = msg({
  message: 'Previous columns',
  comment: 'A button showing the page’s previous two columns of text',
})

/** The same in vertical text, shown a screen at a time. */
const NEXT_PART = msg({
  message: 'Next part of the page',
  comment: 'A button showing the next screen of a page of vertical text',
})
const PREVIOUS_PART = msg({
  message: 'Previous part of the page',
  comment: 'A button showing the previous screen of a page of vertical text',
})

function arrowLabel({
  i18n,
  target,
  direction,
  hasMore,
  vertical,
}: {
  i18n: I18n
  target: NavTarget
  direction: Direction
  hasMore: boolean
  vertical: boolean
}): string {
  if (!hasMore) return navLabel(i18n, target, direction)
  if (vertical) return i18n._(direction === 'prev' ? PREVIOUS_PART : NEXT_PART)
  return i18n._(direction === 'prev' ? PREVIOUS_COLUMNS : NEXT_COLUMNS)
}

const arrowClass =
  'fixed top-1/2 z-30 hidden size-14 eink:size-16 -translate-y-1/2 place-items-center rounded-full border border-r-line bg-r-paper/70 eink:bg-r-paper text-r-ink shadow-sm backdrop-blur-md transition hover:border-r-accent/50 hover:bg-r-paper disabled:pointer-events-none disabled:opacity-0 min-[1280px]:grid min-[1000px]:rail-hidden:grid min-[1000px]:fullscreen:grid min-[900px]:ask-open:hidden! scroll-mode:hidden!'

/** The left arrow clears the Contents rail beside the page; in a right-to-left book it is the next one. */
const leftSideClass = 'left-[calc(288px+20px)] rail-hidden:left-5 fullscreen:left-5'

function SideArrow({
  direction,
  target,
  progression,
  vertical,
  hasMore,
  onClick,
}: {
  direction: Direction
  target: NavTarget
  progression: TextDirection
  vertical: boolean
  hasMore: boolean
  onClick: () => void
}) {
  const { i18n } = useLingui()
  const onLeft = isLeftSide(direction, progression)
  const disabled = (direction === 'prev' ? target.kind === 'start' : target.kind === 'end') && !hasMore
  return (
    <button
      type="button"
      data-testid={direction === 'prev' ? 'reader-previous-arrow' : 'reader-next-arrow'}
      aria-label={arrowLabel({ i18n, target, direction, hasMore, vertical })}
      disabled={disabled}
      onClick={onClick}
      className={cn(arrowClass, onLeft ? leftSideClass : 'right-5')}
    >
      <Chevron direction={direction} progression={progression} className="size-6" />
    </button>
  )
}

/**
 * The arrows beside the page, which step back and forward: a page, or a spread while two columns or vertical text show.
 * `more` says whether spreads are left before and after the one shown, so the arrows still step on a book's first or
 * last page, and are named for what they show rather than for the page beyond.
 */
export function SideArrows({
  view,
  progression,
  vertical,
  step,
  more,
}: {
  view: ReaderView
  progression: TextDirection
  vertical: boolean
  step: (direction: Direction) => void
  more: { prev: boolean; next: boolean }
}) {
  const { prev, next } = view.nav
  return (
    <>
      <SideArrow
        direction="prev"
        target={prev}
        progression={progression}
        vertical={vertical}
        hasMore={more.prev}
        onClick={() => step('prev')}
      />
      <SideArrow
        direction="next"
        target={next}
        progression={progression}
        vertical={vertical}
        hasMore={more.next}
        onClick={() => step('next')}
      />
    </>
  )
}
