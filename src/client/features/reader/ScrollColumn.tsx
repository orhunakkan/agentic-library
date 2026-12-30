import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import { useReducedMotionConfig } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { useToast } from '~/client/components/Toast'
import { cn } from '~/client/lib/cn'
import { getReaderPage } from '~/server/functions'
import type { TextDirection } from '~/shared/content/direction'
import type { NavTarget } from '~/shared/content/navigation'
import { readerParams } from '~/shared/content/position'
import type { ReaderView } from '~/shared/content/reader-view'
import type { ColumnIntent } from './navigation-intent'
import { ARTICLE_CLASS, ARTICLE_SIDES, type OnRoot, PageBody } from './Page'
import {
  appended,
  type Column,
  type ColumnPage,
  columnAt,
  nextHref,
  onRouteChange,
  pageAtLine,
  prepended,
  prevHref,
} from './scroll-column'
import { bandTop } from './text-blocks'

const LINE = 0.3
const HOLD_MS = 250
const SETTLE_MS = 150
const SELF_SCROLL_CAP_MS = 1500
const SETTLE_AFTER_INSERT_MS = 2000
const USER_SCROLL = ['wheel', 'touchstart', 'keydown'] as const

/** A place in a page: how far the window's top sits below the top of the page at `href`. */
interface Place {
  href: string
  offset: number
}

export interface ColumnHandle {
  reveal: (href: string, options: { scroll: boolean }) => void
  pageAtLine: () => string | null
}

function pageName(i18n: I18n, view: ReaderView): string {
  if (view.page.kind === 'paged') {
    const { pageNumber } = view.page
    return i18n._(msg`Page ${pageNumber}`)
  }
  const { page, pageCount } = view.nav.status
  return i18n._(msg`Page ${page} of ${pageCount}`)
}

function useLoadPage() {
  const router = useRouter()
  return useCallback(
    async (href: string): Promise<ColumnPage | null> => {
      try {
        const matches = (await router.preloadRoute({ href } as never)) as { loaderData?: unknown }[] | undefined
        for (const match of matches ?? []) {
          const view = (match.loaderData as { view?: ReaderView } | undefined)?.view
          if (view?.canonicalPath === href) return { href, view }
        }
      } catch {}
      const params = readerParams(href)
      if (!params) return null
      try {
        const { view } = await getReaderPage({ data: params })
        return view.canonicalPath === href ? { href, view } : null
      } catch {
        return null
      }
    },
    [router],
  )
}

/** Runs `onStop` once when the reader scrolls, after `timeoutMs`, or when the returned `stop` is called. */
function untilUserScrolls(onStop: () => void, timeoutMs = SETTLE_AFTER_INSERT_MS): () => void {
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    window.clearTimeout(timer)
    for (const type of USER_SCROLL) window.removeEventListener(type, stop)
    onStop()
  }
  const timer = window.setTimeout(stop, timeoutMs)
  for (const type of USER_SCROLL) window.addEventListener(type, stop, { passive: true })
  return stop
}

/** Keeps an anchored page at its viewport offset while an earlier page prepended above it settles. */
function holdPrependAnchor(
  at: { href: string; top: number },
  el: HTMLElement,
  inserted: HTMLElement | undefined,
  holding: React.RefObject<(() => void) | null>,
): void {
  const putBack = () => {
    const moved = el.getBoundingClientRect().top - at.top
    if (Math.abs(moved) >= 1) window.scrollBy(0, moved)
  }
  putBack()
  holding.current?.()
  const frame = window.requestAnimationFrame(putBack)
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(putBack)
  if (inserted) observer?.observe(inserted)
  const stop = untilUserScrolls(() => {
    window.cancelAnimationFrame(frame)
    observer?.disconnect()
    if (holding.current === stop) holding.current = null
  })
  holding.current = stop
}

/**
 * Remembers where the reader was on each page they left for another address, and restores that offset when returning
 * through browser history so following a link in the text loses no ground coming back.
 */
function useReturnPlace(
  articles: React.RefObject<Map<string, HTMLElement>>,
  routeHref: React.RefObject<string>,
  endSelfScroll: () => void,
) {
  const router = useRouter()
  const placesLeft = useRef(new Map<string, number>())
  const returningTo = useRef<string | null>(null)
  useEffect(
    () =>
      router.history.subscribe(({ location, action }) => {
        if (action.type === 'REPLACE') return
        if (action.type !== 'PUSH') {
          returningTo.current = location.pathname
          return
        }
        const el = articles.current.get(routeHref.current)
        if (el) placesLeft.current.set(routeHref.current, -el.getBoundingClientRect().top)
      }),
    [router, articles, routeHref],
  )
  const placeOnReturn = (href: string): Place | null => {
    const returning = returningTo.current === href
    returningTo.current = null
    const offset = returning ? placesLeft.current.get(href) : undefined
    return offset === undefined ? null : { href, offset }
  }
  /**
   * The place being gone back to. The column is put there once its page is on screen, and again after the router's
   * own scrolling for the move, which may come before or after; it lets go when the reader scrolls, or after a while.
   */
  const placeTo = useRef<(Place & { stop: () => void }) | null>(null)
  const holdPlace = useCallback((place: Place | null) => {
    placeTo.current?.stop()
    if (!place) return
    const stop = untilUserScrolls(() => {
      if (placeTo.current?.stop === stop) placeTo.current = null
    })
    placeTo.current = { ...place, stop }
  }, [])
  useEffect(() => () => placeTo.current?.stop(), [])

  const putAtPlace = useCallback((): boolean => {
    const place = placeTo.current
    const el = place && articles.current.get(place.href)
    if (!place || !el) return false
    endSelfScroll()
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY + place.offset })
    return true
  }, [articles, endSelfScroll])
  useEffect(() => router.subscribe('onRendered', putAtPlace), [router, putAtPlace])

  return { placeOnReturn, holdPlace, putAtPlace }
}

/** Updates the route URL to follow whichever page stays under the reading line, while ignoring programmatic scrolls. */
function useFollowReadingLine({
  columnRef,
  routeHref,
  selfScroll,
  measureLine,
  endSelfScroll,
  intent,
}: {
  columnRef: React.RefObject<Column>
  routeHref: React.RefObject<string>
  selfScroll: React.RefObject<{ settle: number; cap: number } | null>
  measureLine: () => string | null
  endSelfScroll: () => void
  intent: ColumnIntent
}) {
  const router = useRouter()
  const held = useRef<{ href: string; timer: number } | null>(null)
  const dropHeld = useCallback(() => {
    if (held.current) window.clearTimeout(held.current.timer)
    held.current = null
  }, [])

  useEffect(() => {
    let frame = 0
    const measure = () => {
      frame = 0
      const href = measureLine()
      if (!href || href === routeHref.current) return dropHeld()
      if (held.current?.href === href) return
      dropHeld()
      held.current = {
        href,
        timer: window.setTimeout(() => {
          held.current = null
          if (selfScroll.current || href === routeHref.current || measureLine() !== href) return
          if (router.latestLocation.pathname !== routeHref.current) return
          if (columnRef.current.pages.some((p) => p.href === href)) intent.follow(href)
        }, HOLD_MS),
      }
    }
    const onScroll = () => {
      const self = selfScroll.current
      if (self) {
        dropHeld()
        window.clearTimeout(self.settle)
        self.settle = window.setTimeout(() => {
          endSelfScroll()
          measure()
        }, SETTLE_MS)
        return
      }
      if (!frame) frame = window.requestAnimationFrame(measure)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.cancelAnimationFrame(frame)
      dropHeld()
      endSelfScroll()
    }
  }, [columnRef, routeHref, selfScroll, intent, measureLine, endSelfScroll, dropHeld, router])

  return dropHeld
}

/** Loads the next or previous page into the column, guarding against concurrent or stale loads. */
function useColumnLoader({
  columnRef,
  setColumn,
  articles,
  anchor,
}: {
  columnRef: React.RefObject<Column>
  setColumn: (next: Column) => void
  articles: React.RefObject<Map<string, HTMLElement>>
  anchor: React.RefObject<{ href: string; top: number } | null>
}) {
  const { t } = useLingui()
  const toast = useToast()
  const loadPage = useLoadPage()
  const inflight = useRef<Promise<boolean> | null>(null)

  return useCallback(
    (end: 'next' | 'prev'): Promise<boolean> => {
      const current = columnRef.current
      if (current.loading) return inflight.current ?? Promise.resolve(false)
      const href = end === 'next' ? nextHref(current) : prevHref(current)
      if (!href) return Promise.resolve(false)
      setColumn({ ...current, loading: end, failed: current.failed === end ? null : current.failed })
      const promise = (async () => {
        const page = await loadPage(href)
        const latest = columnRef.current
        if (latest.pages[0]?.href !== current.pages[0]?.href || latest.chapterIndex !== current.chapterIndex)
          return false
        if (!page) {
          setColumn({ ...latest, loading: null, failed: end })
          if (end === 'prev') toast(t`Couldn’t load the earlier page`)
          return false
        }
        if (end === 'prev') {
          const first = latest.pages[0]
          const el = first && articles.current.get(first.href)
          anchor.current = first && el ? { href: first.href, top: el.getBoundingClientRect().top } : null
        }
        setColumn(end === 'next' ? appended(latest, page) : prepended(latest, page))
        return true
      })()
      inflight.current = promise
      void promise.finally(() => {
        if (inflight.current === promise) inflight.current = null
      })
      return promise
    },
    [columnRef, setColumn, articles, anchor, loadPage, toast, t],
  )
}

/** Triggers loading the next page when the bottom sentinel nears the viewport. */
function useLoadNextSentinel({
  sentinel,
  canLoadNext,
  pages,
  onLoadNext,
}: {
  sentinel: React.RefObject<HTMLDivElement | null>
  canLoadNext: boolean
  pages: readonly ColumnPage[]
  onLoadNext: () => void
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new observer whenever the column's pages change.
  useEffect(() => {
    const el = sentinel.current
    if (!el || !canLoadNext || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onLoadNext()
      },
      { rootMargin: '0px 0px 150% 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [sentinel, canLoadNext, pages, onLoadNext])
}

function LoadEarlierButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  const { t } = useLingui()
  return (
    <div className="absolute inset-x-0 top-0.5 z-10 flex justify-center md:top-[26px]">
      <button
        type="button"
        data-testid="reader-load-earlier"
        onClick={onClick}
        disabled={loading}
        className="inline-flex h-11 items-center gap-2 rounded-full border border-r-line bg-r-paper px-4 font-sans text-[13.5px] text-r-ink shadow-sm transition hover:border-r-accent/50 disabled:opacity-60"
      >
        <ChevronUp className="size-4" aria-hidden />
        {loading ? t`Loading the earlier page…` : t`Show earlier pages`}
      </button>
    </div>
  )
}

function NextPageStatus({ loading, onRetry }: { loading: boolean; onRetry: () => void }) {
  const { t } = useLingui()
  return (
    <div
      role="status"
      data-testid="reader-load-next-status"
      className="flex flex-wrap items-center justify-center gap-3 py-6 font-sans text-[13.5px] text-r-muted"
    >
      {loading ? (
        t`Loading the next page…`
      ) : (
        <>
          {t`Couldn’t load the next page.`}
          <button
            type="button"
            data-testid="reader-load-next-retry"
            onClick={onRetry}
            className="inline-flex h-11 items-center rounded-full border border-r-line bg-r-paper px-4 text-r-ink transition hover:border-r-accent/50"
          >
            {t`Retry`}
          </button>
        </>
      )}
    </div>
  )
}

/** Reconciles the mounted column when the route moves to another page, resetting or scrolling as navigation intent dictates. */
function useColumnRouteSync({
  view,
  columnRef,
  scrollTarget,
  intent,
  dropHeld,
  placeOnReturn,
  holdPlace,
  putAtPlace,
  endSelfScroll,
  setColumn,
  scrollToPage,
}: {
  view: ReaderView
  columnRef: React.RefObject<Column>
  scrollTarget: React.RefObject<string | null>
  intent: ColumnIntent
  dropHeld: () => void
  placeOnReturn: (href: string) => Place | null
  holdPlace: (place: Place | null) => void
  putAtPlace: () => boolean
  endSelfScroll: () => void
  setColumn: (next: Column) => void
  scrollToPage: (href: string) => void
}) {
  const hash = useRouterState({ select: (state) => state.location.hash })
  const seenPath = useRef(view.canonicalPath)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per route page.
  useEffect(() => {
    if (seenPath.current === view.canonicalPath) return
    seenPath.current = view.canonicalPath
    dropHeld()
    const arrival = intent.arrival(view.canonicalPath)
    const change = onRouteChange(columnRef.current, view, arrival === 'leave')
    const toHighlight = /^#?highlight-/.test(hash)
    const returnPlace = toHighlight ? null : placeOnReturn(view.canonicalPath)
    holdPlace(returnPlace)
    if (change.kind === 'reset') {
      endSelfScroll()
      scrollTarget.current = null
      setColumn(change.column)
      if (!toHighlight && !returnPlace) window.scrollTo({ top: 0 })
      return
    }
    if (change.kind === 'scroll' && arrival === 'place' && !toHighlight && !putAtPlace()) {
      const page = columnRef.current.pages[change.index]
      if (page) scrollToPage(page.href)
    }
  }, [view.canonicalPath])
}

function ColumnPageArticle({
  page,
  first,
  articles,
  onFootnote,
  onRoot,
  corner,
}: {
  page: ColumnPage
  first: boolean
  articles: React.RefObject<Map<string, HTMLElement>>
  onFootnote: (path: string, id: string) => void
  onRoot: OnRoot
  corner: React.ReactNode
}) {
  const { i18n } = useLingui()
  const label = pageName(i18n, page.view)
  return (
    <div>
      {!first && (
        <p
          aria-hidden
          className="border-t border-r-line py-2 text-center font-sans text-[12px] text-r-muted tabular md:hidden"
        >
          {label}
        </p>
      )}
      <article
        ref={(el) => {
          if (!el) return
          articles.current.set(page.href, el)
          return () => {
            if (articles.current.get(page.href) === el) articles.current.delete(page.href)
          }
        }}
        data-page-href={page.href}
        data-testid="reader-page"
        data-key={page.href}
        aria-label={label}
        className={cn(ARTICLE_CLASS, first ? 'md:mt-12 fullscreen:md:mt-6' : 'md:mt-6')}
      >
        <PageBody view={page.view} onFootnote={(id) => onFootnote(page.href, id)} onRoot={onRoot} corner={corner} />
      </article>
    </div>
  )
}

export function ScrollColumn({
  view,
  areaRef,
  onRoot,
  onFootnote,
  corner,
  onPages,
  intent,
  handle,
}: {
  view: ReaderView
  areaRef: React.Ref<HTMLDivElement>
  onRoot: OnRoot
  onFootnote: (path: string, id: string) => void
  corner: (page: ReaderView) => React.ReactNode
  onPages: (pages: readonly ColumnPage[]) => void
  intent: ColumnIntent
  handle: React.RefObject<ColumnHandle | null>
}) {
  /** Reduced as the device asks, or always on an e-ink display, as the Reader's MotionConfig says. */
  const reduce = useReducedMotionConfig()
  const [column, setColumnState] = useState<Column>(() => columnAt(view))
  const columnRef = useRef(column)
  const setColumn = useCallback((next: Column) => {
    columnRef.current = next
    setColumnState(next)
  }, [])
  const articles = useRef(new Map<string, HTMLElement>())
  const anchor = useRef<{ href: string; top: number } | null>(null)
  const holding = useRef<(() => void) | null>(null)
  useEffect(() => () => holding.current?.(), [])
  const scrollTarget = useRef<string | null>(null)
  const selfScroll = useRef<{ settle: number; cap: number } | null>(null)
  const routeHref = useRef(view.canonicalPath)
  routeHref.current = view.canonicalPath

  const endSelfScroll = useCallback(() => {
    const self = selfScroll.current
    if (!self) return
    window.clearTimeout(self.settle)
    window.clearTimeout(self.cap)
    selfScroll.current = null
  }, [])

  const { placeOnReturn, holdPlace, putAtPlace } = useReturnPlace(articles, routeHref, endSelfScroll)
  useEffect(() => onPages(column.pages), [column.pages, onPages])

  const load = useColumnLoader({ columnRef, setColumn, articles, anchor })

  const scrollToPage = useCallback(
    (href: string) => {
      const el = articles.current.get(href)
      if (!el) {
        scrollTarget.current = href
        return
      }
      scrollTarget.current = null
      endSelfScroll()
      selfScroll.current = { settle: 0, cap: window.setTimeout(endSelfScroll, SELF_SCROLL_CAP_MS) }
      const below = bandTop() + (window.innerWidth >= 900 ? 16 : 48)
      window.scrollTo({
        top: el.getBoundingClientRect().top + window.scrollY - below,
        behavior: reduce ? 'auto' : 'smooth',
      })
    },
    [reduce, endSelfScroll],
  )

  const measureLine = useCallback((): string | null => {
    const pages = columnRef.current.pages
    const tops = pages.map((p) => articles.current.get(p.href)?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY)
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2
    return pages[pageAtLine(tops, window.innerHeight * LINE, atBottom)]?.href ?? null
  }, [])

  const reveal = useCallback(
    (href: string, { scroll }: { scroll: boolean }) => {
      const chapter = columnRef.current.pages[0]?.view.nav.dots.map((d) => d.href) ?? []
      const target = chapter.indexOf(href)
      if (target < 0) return
      if (scroll) {
        holdPlace(null)
        scrollTarget.current = href
      }
      void (async () => {
        for (let guard = 0; guard <= chapter.length; guard++) {
          const pages = columnRef.current.pages
          if (pages.some((p) => p.href === href)) break
          const first = chapter.indexOf(pages[0]?.href ?? '')
          if (!(await load(target < first ? 'prev' : 'next'))) return
        }
        if (scroll) scrollToPage(href)
      })()
    },
    [holdPlace, load, scrollToPage],
  )
  useEffect(() => {
    handle.current = { reveal, pageAtLine: measureLine }
    return () => {
      handle.current = null
    }
  }, [handle, reveal, measureLine])

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after the column's pages change.
  useLayoutEffect(() => {
    const at = anchor.current
    anchor.current = null
    const el = at && articles.current.get(at.href)
    const above = columnRef.current.pages[0]
    const inserted = above && articles.current.get(above.href)
    if (at && el) holdPrependAnchor(at, el, inserted, holding)
    if (putAtPlace()) return
    if (scrollTarget.current && articles.current.has(scrollTarget.current)) scrollToPage(scrollTarget.current)
  }, [column.pages])

  const dropHeld = useFollowReadingLine({
    columnRef,
    routeHref,
    selfScroll,
    measureLine,
    endSelfScroll,
    intent,
  })

  useColumnRouteSync({
    view,
    columnRef,
    scrollTarget,
    intent,
    dropHeld,
    placeOnReturn,
    holdPlace,
    putAtPlace,
    endSelfScroll,
    setColumn,
    scrollToPage,
  })

  const sentinel = useRef<HTMLDivElement>(null)
  const canLoadNext = nextHref(column) !== null && !column.loading && column.failed !== 'next'
  const loadNext = useCallback(() => {
    void load('next')
  }, [load])
  useLoadNextSentinel({ sentinel, canLoadNext, pages: column.pages, onLoadNext: loadNext })

  const last = column.pages.at(-1)?.view
  const end = last && nextHref(column) === null ? last.nav.next : null
  const canLoadPrev = prevHref(column) !== null

  return (
    <div ref={areaRef} className="px-0 pt-0 md:px-6 md:pt-6">
      <div
        id="reader-content"
        tabIndex={-1}
        lang={view.book.language}
        dir={view.book.direction}
        className="relative outline-none"
      >
        {canLoadPrev && <LoadEarlierButton loading={column.loading === 'prev'} onClick={() => void load('prev')} />}
        {column.pages.map((page, i) => (
          <ColumnPageArticle
            key={page.href}
            page={page}
            first={i === 0}
            articles={articles}
            onFootnote={onFootnote}
            onRoot={onRoot}
            corner={corner(page.view)}
          />
        ))}
        <div ref={sentinel} aria-hidden />
        {(column.loading === 'next' || column.failed === 'next') && (
          <NextPageStatus loading={column.loading === 'next'} onRetry={loadNext} />
        )}
        {end && (end.kind === 'chapter' || end.kind === 'end') && (
          <EndCard next={end} book={{ href: view.book.href, title: view.book.title, direction: view.book.direction }} />
        )}
      </div>
    </div>
  )
}

function EndCard({
  next,
  book,
}: {
  next: Extract<NavTarget, { kind: 'chapter' } | { kind: 'end' }>
  book: { href: string; title: string; direction: TextDirection }
}) {
  const { t } = useLingui()
  const chapter = next.kind === 'chapter' ? next : null
  /** The card sits in the book's direction, so its chevron is at the end the pages go to, and points there. */
  const Forward = book.direction === 'rtl' ? ChevronLeft : ChevronRight
  return (
    <AppLink
      href={chapter ? chapter.href : book.href}
      data-testid="reader-end-link"
      preload={false}
      className={cn(
        'mx-auto mt-6 flex min-h-11 w-full items-center justify-between gap-4 border-y border-r-line bg-r-paper py-5 font-sans text-r-ink transition hover:border-r-accent/50 md:rounded-[3px] md:border',
        ARTICLE_SIDES,
      )}
    >
      <span className="min-w-0">
        <span className="eyebrow block text-r-accent">{chapter ? t`Next chapter` : t`End of book`}</span>
        <span className="mt-1 block text-[17px] font-medium text-balance">{chapter ? chapter.title : book.title}</span>
      </span>
      <Forward className="size-5 shrink-0 text-r-muted" aria-hidden />
    </AppLink>
  )
}
