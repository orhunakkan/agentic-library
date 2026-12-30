import { Drawer } from '@base-ui/react/drawer'
import { useLingui } from '@lingui/react/macro'
import { useRouteContext, useRouter, useRouterState } from '@tanstack/react-router'
import { ArrowLeft, CloudOff, List, Maximize, Minimize, PenLine, Share2 } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppLink, isPlainClick } from '~/client/components/AppLink'
import { useToast } from '~/client/components/Toast'
import { AskPanel } from '~/client/features/ask/AskPanel'
import { QUOTE_MAX } from '~/client/features/ask/ask-client'
import { askPlaceOf } from '~/client/features/ask/ask-place'
import { RecapOffer } from '~/client/features/ask/RecapOffer'
import { EXPLAIN_QUESTION, RECAP_QUESTION } from '~/client/features/ask/suggestions'
import { useAsk } from '~/client/features/ask/use-ask'
import { useAskVoice } from '~/client/features/ask-voice/use-ask-voice'
import { BookmarkRibbon } from '~/client/features/bookmarks/BookmarkRibbon'
import { BookmarksTab, bookmarkCount } from '~/client/features/bookmarks/BookmarksTab'
import { useAudioBookmarks } from '~/client/features/bookmarks/use-audio-bookmarks'
import { useBookmarks } from '~/client/features/bookmarks/use-bookmarks'
import { rangeFor, readPage } from '~/client/features/highlights/dom-text'
import { HighlightPopover } from '~/client/features/highlights/HighlightPopover'
import { type Editing, HighlightsTab } from '~/client/features/highlights/HighlightsTab'
import { clearPaint, hitTest, paintPages, paintSpeaking, paintWord } from '~/client/features/highlights/paint'
import { type Selected, SelectionToolbar } from '~/client/features/highlights/SelectionToolbar'
import { browserShareDeps, shareHighlightImage } from '~/client/features/highlights/share-image'
import { type HighlightItem, type NewHighlight, useHighlights } from '~/client/features/highlights/use-highlights'
import { LookupCard } from '~/client/features/lookup/LookupCard'
import { useLookup } from '~/client/features/lookup/use-lookup'
import { InkStrips } from '~/client/features/notes/InkStrips'
import { newNoteSearch } from '~/client/features/notes/link-search'
import { type NotesInText, NotesPanel, type PanelView, panelViewOf } from '~/client/features/notes/NotesPanel'
import { paragraphLink, type TextPlace, useOpenStrip } from '~/client/features/notes/OpenStrip'
import { useHandwrittenNotes } from '~/client/features/notes/use-note-links'
import type { NoteToOpen } from '~/client/features/notes/use-open-note'
import { useOfflineMarks } from '~/client/features/offline/use-offline-marks'
import { narratedClips } from '~/client/features/player/narration'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { type WordSpan, wordMark } from '~/client/features/read-aloud/word-mark'
import { noteFinished } from '~/client/features/reading-stats/finish'
import { RunCodeContext } from '~/client/features/run-code/RunButtons'
import { RunDialog, type RunTarget, useRunEdits } from '~/client/features/run-code/RunDialog'
import { runAccess } from '~/client/features/run-code/run-access'
import { useRunSession } from '~/client/features/run-code/use-run-session'
import { ReadElsewhere } from '~/client/features/sync/ReadElsewhere'
import { XrayTab } from '~/client/features/xray/XrayTab'
import { cn } from '~/client/lib/cn'
import { isEmbedded } from '~/client/lib/embed'
import { browserStorage } from '~/client/lib/storage-keys'
import { useMediaQuery } from '~/client/lib/use-media-query'
import { useOnline } from '~/client/lib/use-online'
import { getOverlayClips } from '~/server/account-functions'
import type { OverlayClip, OverlayState } from '~/shared/audiobooks/overlay'
import { isPrivateBookSlug } from '~/shared/content/book-slug'
import type { NavTarget } from '~/shared/content/navigation'
import { toStored } from '~/shared/content/position'
import type { AudiobookPlayer } from '~/shared/content/private-book'
import { labelOf, positionOf, type ReaderView } from '~/shared/content/reader-view'
import { AutoScrollBar, type PageInView, useAutoScroll } from './AutoScroll'
import { AskButton, IconButton, ListenButton, ReadAloudButton } from './ChromeButtons'
import { ContentsDrawer, TocPanel, type TocTab } from './Contents'
import { useChapterLinks } from './chapter-links'
import { rememberReading } from './continue-reading'
import { episodeForChapter } from './listen'
import * as navigation from './navigation-intent'
import { useNoteLinks } from './note-links'
import { clipAt, clipFrom } from './overlay-follow'
import type { OwnFontView } from './own-font'
import {
  type Direction,
  type OnRoot,
  type OnTap,
  Page,
  type PageRoot,
  type SpreadLayout,
  type Turn,
  turnFor,
} from './Page'
import { BottomBar, SideArrows } from './PageNav'
import { PictureViewer, usePictureLinks } from './PictureViewer'
import { keyStep, type PageStep, type ReaderOverlays, TYPING_OR_DIALOG } from './page-keys'
import { screenStep, tapZone } from './page-turns'
import { LEADING_VALUES, MEASURE_VALUES, type ReaderPrefs } from './prefs'
import { type FreeBand, ReadingRuler } from './ReadingRuler'
import { nextPageHref } from './reading-speed'
import { type ColumnHandle, ScrollColumn } from './ScrollColumn'
import { SettingsPopover } from './SettingsPopover'
import { AskSheet, FootnoteSheet, NotesSheet, type OpenNote } from './Sheets'
import { type ShownWord, SpeedReader } from './SpeedReader'
import type { ColumnPage } from './scroll-column'
import {
  inFlow,
  SPREAD_GAP,
  SPREAD_PADDING_Y,
  type SpreadWay,
  spreadAt,
  spreadColumn,
  spreadCount,
  spreadScroll,
  spreadStep,
  startOffset,
  verticalScreen,
} from './spread'
import { bandTop, blockAt, firstTextReached, rangeAt, textBlocks } from './text-blocks'
import { useReaderPrefs } from './use-reader-prefs'
import { useReadingSpeed } from './use-reading-speed'
import { markScrollers, scrollsFirst } from './vertical'

type FootnoteAt = { kind: 'paged'; path: string; id: string } | { kind: 'html'; html: string }

function useEmbedded(): boolean {
  const [embedded, setEmbedded] = useState(false)
  useEffect(() => setEmbedded(isEmbedded()), [])
  return embedded
}

/** Tracks the currently mounted page views and their text root elements across single-page and scroll layouts. */
function usePageRoots(view: ReaderView, scrollMode: boolean, columnPages: readonly ColumnPage[]) {
  const mounted: readonly ReaderView[] = useMemo(
    () => (scrollMode && columnPages.length > 0 ? columnPages.map((p) => p.view) : [view]),
    [scrollMode, columnPages, view],
  )
  const viewFor = useCallback((path: string) => mounted.find((v) => v.canonicalPath === path) ?? null, [mounted])
  const [roots, setRoots] = useState<ReadonlyMap<string, HTMLElement>>(() => new Map())
  const onRoot: OnRoot = useCallback(({ el, path }, isMounted) => {
    setRoots((current) => {
      if (isMounted ? current.get(path) === el : current.get(path) !== el) return current
      const next = new Map(current)
      if (isMounted) next.set(path, el)
      else next.delete(path)
      return next
    })
  }, [])
  const pageRoot = roots.get(view.canonicalPath) ?? null
  const rootOf = useCallback(
    (node: Node): PageRoot | null => {
      for (const [path, el] of roots) if (viewFor(path) && el.contains(node)) return { el, path }
      return null
    },
    [roots, viewFor],
  )
  return { mounted, viewFor, roots, onRoot, pageRoot, rootOf }
}

/** Handles page turns, one-screen stepping, and spread-aware forward/backward navigation. */
function usePageStepping({
  nav,
  scrollMode,
  column,
  intent,
  stopFollowing,
  moveSpread,
  reduce,
}: {
  nav: ReaderView['nav']
  scrollMode: boolean
  column: React.RefObject<ColumnHandle | null>
  intent: NavigationIntent
  stopFollowing: () => void
  moveSpread: (direction: Direction) => 'shown' | 'turn' | 'off'
  reduce: boolean
}) {
  const router = useRouter()
  const navRef = useRef(nav)
  navRef.current = nav

  /** Turns to `target`; answers whether the turn went, false when it was refused or failed. */
  const goTo = useCallback(
    async (target: NavTarget, direction: Turn): Promise<boolean> => {
      if (target.kind === 'start' || target.kind === 'end' || !intent.canTurn()) return false
      stopFollowing()
      if (scrollMode && target.kind === 'page' && column.current) {
        column.current.reveal(target.href, { scroll: true })
        return true
      }
      intent.send({ type: 'turned', turn: direction })
      try {
        await router.navigate({ href: target.href })
        return true
      } catch {
        intent.send({ type: 'turnFailed' })
        return false
      }
    },
    [router, stopFollowing, scrollMode, column, intent],
  )
  const turnPage = useCallback(
    (direction: Direction) =>
      goTo(direction === 'next' ? navRef.current.next : navRef.current.prev, turnFor(direction)),
    [goTo],
  )

  /** One screen down or up the page, the way a page turner reads, and the next or previous page past its end. */
  const stepScreen = useCallback(
    (direction: Direction) => {
      const page = document.getElementById('reader-content')?.getBoundingClientRect()
      if (!page) return
      const free = freeBand()
      const move = screenStep(direction, {
        pageTop: page.top,
        pageBottom: page.bottom,
        viewTop: free.top,
        viewBottom: free.bottom,
      })
      if (move.kind === 'turn') turnPage(direction)
      else window.scrollBy({ top: move.by, behavior: reduce ? 'auto' : 'smooth' })
    },
    [turnPage, reduce],
  )

  /**
   * A step forward or back, from a key, a tap, a swipe or a side arrow: the next or previous spread while two columns
   * show, turning the page past its first or last; otherwise a whole page, or a screen down or up it, as `by` says.
   */
  const step = useCallback(
    (direction: Direction, by: PageStep['by']) => {
      const moved = moveSpread(direction)
      if (moved === 'shown') return
      if (moved === 'turn' || by === 'page') turnPage(direction)
      else stepScreen(direction)
    },
    [moveSpread, turnPage, stepScreen],
  )

  return { goTo, turnPage, step }
}

/** Reads which page, text offset, and text block are currently at the top of the reading viewport. */
function useViewportPlace({
  scrollMode,
  view,
  viewFor,
  column,
  roots,
  firstShown,
}: {
  scrollMode: boolean
  view: ReaderView
  viewFor: (path: string) => ReaderView | null
  column: React.RefObject<ColumnHandle | null>
  roots: ReadonlyMap<string, HTMLElement>
  firstShown: () => number | null
}) {
  /** The page the reader is in: the one shown, or in the scroll layout the one at the reading line. */
  const pageInView = useCallback((): PageInView | null => {
    if (!scrollMode) {
      const article = document.getElementById('reader-content')
      return article ? { href: view.canonicalPath, article, words: view.words.page } : null
    }
    const href = column.current?.pageAtLine() ?? null
    const page = href ? viewFor(href) : null
    const article = href ? document.querySelector<HTMLElement>(`[data-page-href="${CSS.escape(href)}"]`) : null
    return href && page && article ? { href, article, words: page.words.page } : null
  }, [scrollMode, view, viewFor, column])

  /**
   * The page in view, by its address and its text's root, with the page-text offset of the first text on screen: the
   * first in the spread while two columns show, or else the first whose box reaches below the free band's top.
   */
  const textInView = () => {
    const inView = pageInView()
    const root = inView && roots.get(inView.href)
    if (!inView || !root) return null
    const top = bandTop()
    return { href: inView.href, root, first: firstShown() ?? firstTextReached(root, (box) => box.bottom > top) }
  }

  /** The first block of the page in view: the one the first text on screen is in. */
  const blockInView = (): TextPlace | null => {
    const inView = textInView()
    if (!inView) return null
    const block = blockAt(inView.root, inView.first ?? Number.MAX_SAFE_INTEGER)
    return block && { path: inView.href, start: block.start }
  }

  return { pageInView, textInView, blockInView }
}

/** Coordinates navigation intent, reading history, completion tracking, and overlay dismissal on page arrival. */
function usePageArrival({
  view,
  signedIn,
  intent,
  setTurn,
  onCloseOverlays,
}: {
  view: ReaderView
  signedIn: boolean
  intent: NavigationIntent
  setTurn: (turn: Turn) => void
  onCloseOverlays: () => void
}) {
  const { i18n } = useLingui()
  const toast = useToast()
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per page.
  useEffect(() => {
    const arrived = intent.arrival(view.canonicalPath, false)
    intent.send({ type: 'arrived', href: view.canonicalPath })
    if (view.nav.next.kind === 'end') void noteFinished(view.book.slug, view.book.title, { signedIn, toast, i18n })
    if (arrived.turn !== null) setTurn(arrived.turn)
    if (arrived.closeOverlays) onCloseOverlays()
    rememberReading(view)
  }, [view.canonicalPath])
}

/** Listens for keyboard page/screen navigation shortcuts while no blocking overlay or scroller handles them. */
function usePageKeyboard({
  overlays,
  scrollMode,
  progression,
  step,
}: {
  overlays: ReaderOverlays
  scrollMode: boolean
  progression: SpreadWay['progression']
  step: (direction: Direction, by: PageStep['by']) => void
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const pressed = keyStep(event, overlays, { layout: scrollMode ? 'scroll' : 'pages', progression })
      if (!pressed || scrollsFirst(event)) return
      event.preventDefault()
      step(pressed.direction, pressed.by)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, overlays, scrollMode, progression])
}

/** Coordinates scroll-column route syncing, layout switches out of scroll mode, and in-chapter link clicks. */
function useScrollTransition({
  view,
  scrollMode,
  column,
  roots,
  intent,
  voicePlacesPage,
  carryPlace,
  update,
  setTocOpen,
}: {
  view: ReaderView
  scrollMode: boolean
  column: React.RefObject<ColumnHandle | null>
  roots: ReadonlyMap<string, HTMLElement>
  intent: NavigationIntent
  voicePlacesPage: (href: string) => boolean
  carryPlace: (from: PageRoot) => void
  update: (patch: Partial<ReaderPrefs>) => void
  setTocOpen: (open: boolean) => void
}) {
  const router = useRouter()
  const voicePlacesRef = useRef(voicePlacesPage)
  voicePlacesRef.current = voicePlacesPage
  const [columnIntent] = useState<navigation.ColumnIntent>(() => ({
    follow: (href) => {
      intent.send({ type: 'scrolledTo', href })
      void router
        .navigate({ href, replace: true, resetScroll: false })
        .catch(() => intent.send({ type: 'scrollFailed', href }))
    },
    arrival: (href) => intent.arrival(href, voicePlacesRef.current(href)).column,
  }))
  const leftScroll = useRef(false)
  const updatePrefs = (patch: Partial<ReaderPrefs>) => {
    if (view.book.vertical && patch.vertical !== undefined) {
      const path = (scrollMode && column.current?.pageAtLine()) || view.canonicalPath
      const el = roots.get(path)
      if (el) carryPlace({ el, path })
    }
    if ((patch.layout === 'pages' || (view.book.vertical && patch.vertical)) && scrollMode) {
      const href = column.current?.pageAtLine()
      if (href && href !== view.canonicalPath) void router.navigate({ href, replace: true })
      leftScroll.current = true
    }
    update(patch)
  }
  useEffect(() => {
    if (!scrollMode && leftScroll.current) window.scrollTo({ top: 0 })
  }, [scrollMode])
  const settingsClosed = () => {
    if (scrollMode || !leftScroll.current) return
    leftScroll.current = false
    window.requestAnimationFrame(() => window.scrollTo({ top: 0 }))
  }
  const scrollToLinked = (event: React.MouseEvent) => {
    if (!scrollMode || !isPlainClick(event)) return
    const link = (event.target as HTMLElement).closest?.('a[href^="/read/"]')
    const href = link?.getAttribute('href')
    if (!href || href.includes('#') || !view.nav.dots.some((d) => d.href === href) || !column.current) return
    event.preventDefault()
    setTocOpen(false)
    column.current.reveal(href, { scroll: true })
  }
  return { columnIntent, updatePrefs, settingsClosed, scrollToLinked }
}

/** Shares the current page URL through the system share sheet, falling back to copying it to the clipboard. */
function useSharePage(view: ReaderView) {
  const { t } = useLingui()
  const toast = useToast()
  return async () => {
    const url = new URL(view.canonicalPath, window.location.origin).toString()
    const title = `${view.book.title} · ${view.chapterTitle}`
    if (navigator.share) {
      try {
        await navigator.share({ title, url })
        return
      } catch (error) {
        if ((error as DOMException).name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      toast(t`Link copied`)
    } catch {
      toast(url)
    }
  }
}

function resolveOpenNote(
  footnoteAt: FootnoteAt | null,
  viewFor: (path: string) => ReaderView | null,
): OpenNote | undefined {
  if (!footnoteAt) return undefined
  if (footnoteAt.kind === 'html') return footnoteAt
  const page = viewFor(footnoteAt.path)?.page
  const footnote = page?.kind === 'paged' ? page.footnotes.find((f) => f.id === footnoteAt.id) : undefined
  return footnote && { kind: 'paged', footnote }
}

export function Reader({
  view,
  signedIn,
  offline = false,
  offlineAccount = null,
  audio = null,
}: {
  view: ReaderView
  signedIn: boolean
  offline?: boolean
  /** The recording read in this book's chapters: the book's own, or a private ebook's paired audiobook. */
  audio?: AudiobookPlayer | null
  /**
   * Offline, the account whose highlights and bookmarks are kept with this download: the reader can highlight and
   * bookmark, and the changes wait to be sent. Null shows neither offline.
   */
  offlineAccount?: string | null
}) {
  const { t } = useLingui()
  const desktop = useMediaQuery('(min-width: 900px)')
  const [prefs, update, ownFont] = useReaderPrefs(view.book.vertical)
  /** Set in vertical lines, always in pages, which turn right to left. */
  const vertical = view.book.vertical && prefs.vertical
  const progression = vertical ? 'rtl' : view.book.direction
  const scrollMode = prefs.layout === 'scroll' && !vertical
  const [columnPages, setColumnPages] = useState<readonly ColumnPage[]>([])
  const column = useRef<ColumnHandle | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<'toolbar' | 'floating' | null>(null)
  const [tocOpen, setTocOpen] = useState(false)
  /** The note open in the sheet: a printed page's footnote by its page and id, or an imported book's note. */
  const [footnoteAt, setFootnoteAt] = useState<FootnoteAt | null>(null)
  const [turn, setTurn] = useState<Turn>('fade')
  const intent = useNavigationIntent()
  const readingArea = useRef<HTMLDivElement>(null)
  /** No smooth scrolls or pulses when the device asks for reduced motion, or on an e-ink screen, where they smear. */
  const reduce = useReducedMotion() || prefs.eink
  /**
   * Whether read aloud or an audiobook plays: the player's own `playing` is the audiobook's alone, so the source now
   * playing is asked.
   */
  const { now } = usePlayer()
  const playing = now.source !== null && now.playing

  const embedded = useEmbedded()
  /** Highlights and bookmarks offline, from the copy's snapshot, with changes queued to send later. */
  const keptAs = offline && offlineAccount !== null ? { account: offlineAccount } : null
  const marksOffline = keptAs !== null
  const highlights = useHighlights(view.book.slug, { signedIn, embedded, offline: keptAs })
  const bookmarks = useBookmarks(view.book.slug, { signedIn, embedded, offline: keptAs })
  const lookup = useLookup({ book: view.book.slug, lang: view.book.language, signedIn })
  const online = useOnline()
  const audioBookmarks = useAudioBookmarks(view.book.slug)
  const listening = embedded ? null : audioBookmarks
  const [tocTab, setTocTab] = useState<TocTab>('contents')
  const { picture, close: closePicture } = usePictureLinks(readingArea)
  useChapterLinks(readingArea)
  useNoteLinks(readingArea, (html) => setFootnoteAt({ kind: 'html', html }))
  const viewer = useRouteContext({ from: '__root__' }).viewer
  useOfflineMarks(
    view.book.slug,
    highlights,
    bookmarks,
    signedIn && !offline && !embedded ? (viewer?.username ?? null) : null,
  )
  const [runTarget, setRunTarget] = useState<RunTarget | null>(null)
  const runEdits = useRunEdits(view.book.slug)
  const runSession = useRunSession(view.book.slug, 'book')
  const runCode = useMemo(() => (offline ? null : { open: setRunTarget }), [offline])

  const { mounted, viewFor, roots, onRoot, pageRoot, rootOf } = usePageRoots(view, scrollMode, columnPages)
  const spread = useSpread(readingArea, prefs, ownFont, {
    path: view.canonicalPath,
    vertical,
    progression,
    pageRoot,
    turn,
    reduce,
  })

  const narration = useReaderNarration({
    view,
    audio,
    embedded,
    offline,
    roots,
    viewFor,
    column: scrollMode ? column : null,
    intent,
    reveal: spread.revealRange,
  })

  const { goTo, turnPage, step } = usePageStepping({
    nav: view.nav,
    scrollMode,
    column,
    intent,
    stopFollowing: narration.stopFollowing,
    moveSpread: spread.move,
    reduce,
  })
  const { pageInView, textInView, blockInView } = useViewportPlace({
    scrollMode,
    view,
    viewFor,
    column,
    roots,
    firstShown: spread.firstShown,
  })

  const showTocTab = (tab: TocTab) => {
    setTocTab(tab)
    if (!desktop) setTocOpen(true)
    else if (prefs.sidebarHidden) update({ sidebarHidden: false })
  }
  const openBookmarks = () => showTocTab('bookmarks')
  const openContents = () => {
    setTocTab('contents')
    setTocOpen(true)
  }

  const readerHighlights = useReaderHighlights({
    view,
    highlights,
    roots,
    viewFor,
    readingArea,
    showTocTab,
  })
  const readerNotes = useReaderNotes({
    view,
    signedIn,
    online,
    offline,
    embedded,
    desktop,
    askOpen: prefs.askOpen,
    update,
    roots,
    viewFor,
    pageRoot,
    spread,
    reduce,
    highlightItems: highlights.items,
    blockInView,
    stopFollowing: narration.stopFollowing,
    follow: narration.follow,
  })
  const readerAsk = useReaderAsk({
    view,
    signedIn,
    desktop,
    askOpen: prefs.askOpen,
    update,
    onCloseNotes: readerNotes.close,
    highlightPages: readerHighlights.highlightPages,
  })
  const speed = useSpeedReading({
    roots,
    viewFor,
    textInView,
    goTo,
    revealRange: spread.revealRange,
  })

  useHighlightArrival(
    view.canonicalPath,
    readerHighlights.pageItems,
    spread.root === pageRoot && readerNotes.settled ? pageRoot : null,
    reduce,
    spread.revealRange,
    readerHighlights.setFlash,
  )

  const overlays: ReaderOverlays = useMemo(
    () => ({
      settings: Boolean(settingsOpen),
      contents: tocOpen,
      footnote: Boolean(footnoteAt),
      askSheet: readerAsk.askSheetOpen,
      popover: Boolean(readerHighlights.popover),
      lookup: Boolean(lookup.target),
      picture: Boolean(picture),
      runCode: Boolean(runTarget),
      speedReading: speed.active,
    }),
    [
      settingsOpen,
      tocOpen,
      footnoteAt,
      readerAsk.askSheetOpen,
      readerHighlights.popover,
      lookup.target,
      picture,
      runTarget,
      speed.active,
    ],
  )
  const overlayOpen = Object.values(overlays).some(Boolean)

  const autoScroll = useAutoScroll({
    pageInView,
    freeBand,
    turnPage,
    paged: !scrollMode,
    path: view.canonicalPath,
    next: view.nav.next.kind,
    blocked: overlayOpen || playing || readerNotes.writing,
    overlayOpen,
  })
  useScrollAway(autoScroll.running, autoScroll.pause)
  /** Two columns and vertical text don't scroll, so auto-scroll ends when they show, as when the window widens. */
  const { stop: stopAutoScroll } = autoScroll
  useEffect(() => {
    if (spread.layout) stopAutoScroll()
  }, [spread.layout, stopAutoScroll])
  /**
   * Learns the reader's pace on this device from the pages they turn, not while read aloud or an audiobook plays, nor
   * while auto-scroll sets the pace, nor from a page they wrote on.
   */
  const wordsPerMinute = useReadingSpeed(view, playing || autoScroll.active || speed.active || readerNotes.writing)

  /**
   * A tap on the page's left or right edge steps back or forward a screen, as PageUp and PageDown do, the other way
   * round in a right-to-left book (see tapZone). A tap is left to the browser while an overlay is open, a note is being
   * written in the text or text is selected, and on a link, a control or a painted highlight, whose click then does what it always does.
   */
  const tapPage: OnTap = ({ x, y, target }) => {
    if (readerNotes.writing || overlayOpen || document.getSelection()?.isCollapsed === false) return false
    if ((target as Element | null)?.closest?.(TAP_KEEPS) || hitTest(readerHighlights.ranges.current, x, y)) return false
    const direction = tapZone(x, window.innerWidth, progression)
    if (!direction) return false
    step(direction, 'screen')
    return true
  }

  usePageArrival({
    view,
    signedIn,
    intent,
    setTurn,
    onCloseOverlays: () => {
      setFootnoteAt(null)
      setTocOpen(false)
      readerHighlights.closePopover()
      lookup.dispatch({ type: 'close' })
      closePicture()
    },
  })
  usePageKeyboard({ overlays, scrollMode, progression, step })

  const [fullscreen, toggleFullscreen] = useFullscreen()
  const { columnIntent, updatePrefs, settingsClosed, scrollToLinked } = useScrollTransition({
    view,
    scrollMode,
    column,
    roots,
    intent,
    voicePlacesPage: narration.voicePlacesPage,
    carryPlace: spread.carryPlace,
    update,
    setTocOpen,
  })
  const share = useSharePage(view)

  const ribbonFor = (page: ReaderView) =>
    (offline && !marksOffline) || bookmarks.state === 'off' ? null : (
      <BookmarkRibbon
        pressed={bookmarks.onPage(page.canonicalPath).length > 0}
        state={bookmarks.state}
        onToggle={() => (bookmarks.state === 'signed_out' ? openBookmarks() : bookmarks.toggle(page))}
      />
    )

  const openNote = resolveOpenNote(footnoteAt, viewFor)

  const settingsProps: ReaderSettingsProps = {
    tone: view.book.tone,
    prefs,
    update: updatePrefs,
    syncs: signedIn && !embedded,
    offersRecap: signedIn && !embedded,
    ownFont,
    openWhere: settingsOpen,
    onOpenWhereChange: setSettingsOpen,
    onClosed: settingsClosed,
    playing,
    twoColumns: spread.layout?.axis === 'across',
    verticalBook: view.book.vertical,
    onAutoScroll: () => autoScroll.start(wordsPerMinute),
    onSpeedRead: speed.open,
  }

  const actions: ReaderActionsProps = {
    canListen: narration.canListen,
    listeningHere: narration.listeningHere,
    onListenHere: narration.listenHere,
    canReadAloud: narration.canReadAloud,
    readingHere: narration.readingHere,
    onReadAloudHere: narration.readAloudHere,
    offline,
    onToggleAsk: readerAsk.toggle,
    notesEnabled: readerNotes.enabled,
    notesHere: readerNotes.here,
    onToggleNotes: readerNotes.toggle,
    settingsProps,
    onToggleFullscreen: toggleFullscreen,
  }

  const tocTabs = (onNavigate?: () => void) => ({
    tab: tocTab,
    onTab: setTocTab,
    highlights:
      highlights.state === 'off' ? null : (
        <HighlightsTab
          api={highlights}
          view={view}
          editing={readerHighlights.editing}
          setEditing={readerHighlights.setEditing}
          onNavigate={onNavigate}
          offline={offline && !marksOffline}
          savedLater={marksOffline}
        />
      ),
    highlightCount: highlights.items.length,
    bookmarks:
      bookmarks.state === 'off' ? null : (
        <BookmarksTab
          api={bookmarks}
          audio={listening}
          canPlay={narration.canReadAloud}
          view={view}
          onNavigate={onNavigate}
          offline={offline && !marksOffline}
          savedLater={marksOffline}
        />
      ),
    bookmarkCount: bookmarkCount(bookmarks, listening),
    xray: offline || embedded ? null : <XrayTab view={view} signedIn={signedIn} onNavigate={onNavigate} />,
    offline,
  })

  return (
    <div
      data-reader
      data-tone={view.book.tone}
      className="min-h-[calc(100dvh-var(--site-nav-h))] bg-r-page text-r-ink transition-colors duration-300"
      onClickCapture={(event) => {
        if ((event.target as HTMLElement).closest?.('a[href^="/"]')) narration.stopFollowing()
        scrollToLinked(event)
      }}
    >
      <a
        href="#reader-content"
        data-testid="reader-skip-link"
        className="sr-only z-[80] rounded-full bg-r-accent px-4 py-2 text-sm font-medium text-r-paper focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {t`Skip to content`}
      </a>
      <LoadingBar shows={intent.showsLoadingBar} />

      <ReaderMobileToolbar
        book={view.book}
        tocOpen={tocOpen}
        onOpenContents={openContents}
        onShare={share}
        askExpanded={readerAsk.askSheetOpen}
        notesExpanded={readerNotes.sheetOpen}
        actions={actions}
      />

      <div className="flex">
        <aside
          aria-label={t`Book contents panel`}
          data-chrome
          className="sticky top-[var(--site-nav-h)] z-20 flex h-[calc(100dvh-var(--site-nav-h)-var(--player-h))] w-[288px] shrink-0 flex-col border-r border-r-line bg-r-page max-[899px]:hidden rail-hidden:hidden"
        >
          <TocPanel view={view} onCollapse={() => update({ sidebarHidden: true })} {...tocTabs()} />
        </aside>

        <ReaderStage
          view={view}
          signedIn={signedIn}
          online={online}
          offline={offline}
          embedded={embedded}
          marksOffline={marksOffline}
          prefs={prefs}
          vertical={vertical}
          progression={progression}
          scrollMode={scrollMode}
          turn={turn}
          fullscreen={fullscreen}
          readingArea={readingArea}
          column={column}
          columnIntent={columnIntent}
          setColumnPages={setColumnPages}
          mounted={mounted}
          roots={roots}
          onRoot={onRoot}
          viewFor={viewFor}
          rootOf={rootOf}
          intent={intent}
          spread={spread}
          narration={narration}
          readerHighlights={readerHighlights}
          readerNotes={readerNotes}
          readerAsk={readerAsk}
          lookup={lookup}
          autoScroll={autoScroll}
          speed={speed}
          step={step}
          tapPage={tapPage}
          ribbonFor={ribbonFor}
          onFootnote={setFootnoteAt}
          onShowContents={() => {
            setTocTab('contents')
            update({ sidebarHidden: false })
          }}
          actions={actions}
          runCode={runCode}
          runTarget={runTarget}
          runAccessLevel={runAccess(viewer)}
          runEdits={runEdits}
          runSession={runSession}
          onCloseRun={() => setRunTarget(null)}
          picture={picture}
          onClosePicture={closePicture}
        />

        <ReaderRightPanels offline={offline} readerAsk={readerAsk} readerNotes={readerNotes} />
      </div>

      <BottomBar
        view={view}
        progression={progression}
        goTo={goTo}
        onShare={share}
        progressMode={prefs.progress}
        wordsPerMinute={wordsPerMinute}
        onProgressMode={(progress) => update({ progress })}
      />

      <ReaderSheets
        view={view}
        signedIn={signedIn}
        offline={offline}
        desktop={desktop}
        tocOpen={tocOpen}
        onTocOpenChange={setTocOpen}
        tocTabs={tocTabs(() => setTocOpen(false))}
        highlights={highlights}
        readerHighlights={readerHighlights}
        lookup={lookup}
        openNote={openNote}
        onCloseFootnote={() => setFootnoteAt(null)}
        readerAsk={readerAsk}
        readerNotes={readerNotes}
      />
    </div>
  )
}

interface ReaderActionsProps {
  canListen: boolean
  listeningHere: boolean
  onListenHere: () => void
  canReadAloud: boolean
  readingHere: boolean
  onReadAloudHere: () => void
  offline: boolean
  onToggleAsk: () => void
  notesEnabled: boolean
  notesHere: boolean
  onToggleNotes: () => void
  settingsProps: ReaderSettingsProps
  onToggleFullscreen: () => void
}

function ReaderActionControls({
  where,
  askExpanded,
  notesExpanded,
  askButtonRef,
  actions,
}: {
  where: 'toolbar' | 'floating'
  askExpanded: boolean
  notesExpanded: boolean
  askButtonRef?: React.RefObject<HTMLButtonElement | null>
  actions: ReaderActionsProps
}) {
  const { t } = useLingui()
  const compact = where === 'toolbar'
  const floating = where === 'floating'
  return (
    <>
      {actions.canListen && (
        <ListenButton listening={actions.listeningHere} onClick={actions.onListenHere} compact={compact} />
      )}
      {actions.canReadAloud && (
        <ReadAloudButton reading={actions.readingHere} onClick={actions.onReadAloudHere} compact={compact} />
      )}
      {actions.offline ? (
        <OfflineChip />
      ) : (
        <AskButton ref={askButtonRef} onClick={actions.onToggleAsk} expanded={askExpanded} compact={compact} />
      )}
      <NotesChromeButton
        where={where}
        enabled={actions.notesEnabled}
        notesHere={actions.notesHere}
        expanded={notesExpanded}
        onClick={actions.onToggleNotes}
      />
      <ReaderSettingsPopover where={where} {...actions.settingsProps} />
      <IconButton
        label={t`Read fullscreen`}
        title={floating ? t`Read fullscreen — hide menus` : undefined}
        data-testid="reader-fullscreen"
        onClick={actions.onToggleFullscreen}
        bordered={floating}
      >
        <Maximize className="size-[18px]" />
      </IconButton>
    </>
  )
}

function ReaderMobileToolbar({
  book,
  tocOpen,
  onOpenContents,
  onShare,
  askExpanded,
  notesExpanded,
  actions,
}: {
  book: ReaderView['book']
  tocOpen: boolean
  onOpenContents: () => void
  onShare: () => void
  askExpanded: boolean
  notesExpanded: boolean
  actions: ReaderActionsProps
}) {
  const { t } = useLingui()
  return (
    <div
      data-chrome
      className="sticky top-[var(--site-nav-h)] z-30 flex h-12 items-center gap-1 border-b border-r-line bg-r-page/92 eink:bg-r-page px-2 backdrop-blur-md min-[900px]:hidden eink:h-[57px] eink:overflow-x-auto eink:[scrollbar-width:none]"
    >
      <IconButton label={t`Contents`} data-testid="reader-contents" onClick={onOpenContents} expanded={tocOpen}>
        <List className="size-5" />
      </IconButton>
      <AppLink
        href={book.href}
        data-testid="reader-book-link"
        className="flex min-w-0 flex-1 items-center gap-1 px-1 text-[14px] text-r-muted"
      >
        <ArrowLeft className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{book.title}</span>
      </AppLink>
      <IconButton label={t`Share`} data-testid="reader-share" onClick={onShare}>
        <Share2 className="size-[18px]" />
      </IconButton>
      <ReaderActionControls where="toolbar" askExpanded={askExpanded} notesExpanded={notesExpanded} actions={actions} />
    </div>
  )
}

function ReaderFloatingControls({
  onShowContents,
  askButtonRef,
  askOpen,
  notesOpen,
  fullscreen,
  actions,
}: {
  onShowContents: () => void
  askButtonRef: React.RefObject<HTMLButtonElement | null>
  askOpen: boolean
  notesOpen: boolean
  fullscreen: boolean
  actions: ReaderActionsProps
}) {
  const { t } = useLingui()
  return (
    <>
      <button
        type="button"
        data-chrome
        data-testid="reader-show-contents"
        onClick={onShowContents}
        className="fixed top-[calc(var(--site-nav-h)+16px)] left-4 z-20 hidden h-11 items-center gap-2 rounded-full border border-r-line bg-r-paper/90 eink:bg-r-paper px-3.5 text-[13.5px] shadow-sm backdrop-blur transition hover:border-r-accent/50 eink:h-12 min-[900px]:rail-hidden:inline-flex"
      >
        <List className="size-4" aria-hidden />
        {t`Contents`}
      </button>
      <div
        data-chrome
        className="sticky top-[calc(var(--site-nav-h)+16px)] z-20 float-right mr-4 flex items-center gap-2 max-[899px]:hidden"
      >
        <ReaderActionControls
          where="floating"
          askExpanded={askOpen}
          notesExpanded={notesOpen}
          askButtonRef={askButtonRef}
          actions={actions}
        />
      </div>

      {fullscreen && (
        <button
          type="button"
          data-testid="reader-exit-fullscreen"
          onClick={actions.onToggleFullscreen}
          className="fixed top-4 right-4 z-40 inline-flex h-11 items-center gap-2 rounded-full border border-r-line bg-r-paper/90 eink:bg-r-paper px-3.5 text-[13.5px] shadow-sm backdrop-blur transition hover:border-r-accent/50 eink:h-12"
        >
          <Minimize className="size-4" aria-hidden />
          {t`Exit fullscreen`}
        </button>
      )}
    </>
  )
}

function ReaderStage({
  view,
  signedIn,
  online,
  offline,
  embedded,
  marksOffline,
  prefs,
  vertical,
  progression,
  scrollMode,
  turn,
  fullscreen,
  readingArea,
  column,
  columnIntent,
  setColumnPages,
  mounted,
  roots,
  onRoot,
  viewFor,
  rootOf,
  intent,
  spread,
  narration,
  readerHighlights,
  readerNotes,
  readerAsk,
  lookup,
  autoScroll,
  speed,
  step,
  tapPage,
  ribbonFor,
  onFootnote,
  onShowContents,
  actions,
  runCode,
  runTarget,
  runAccessLevel,
  runEdits,
  runSession,
  onCloseRun,
  picture,
  onClosePicture,
}: {
  view: ReaderView
  signedIn: boolean
  online: boolean
  offline: boolean
  embedded: boolean
  marksOffline: boolean
  prefs: ReaderPrefs
  vertical: boolean
  progression: SpreadWay['progression']
  scrollMode: boolean
  turn: Turn
  fullscreen: boolean
  readingArea: React.RefObject<HTMLDivElement | null>
  column: React.RefObject<ColumnHandle | null>
  columnIntent: navigation.ColumnIntent
  setColumnPages: (pages: readonly ColumnPage[]) => void
  mounted: readonly ReaderView[]
  roots: ReadonlyMap<string, HTMLElement>
  onRoot: OnRoot
  viewFor: (path: string) => ReaderView | null
  rootOf: (node: Node) => PageRoot | null
  intent: NavigationIntent
  spread: ReturnType<typeof useSpread>
  narration: ReturnType<typeof useReaderNarration>
  readerHighlights: ReturnType<typeof useReaderHighlights>
  readerNotes: ReturnType<typeof useReaderNotes>
  readerAsk: ReturnType<typeof useReaderAsk>
  lookup: ReturnType<typeof useLookup>
  autoScroll: ReturnType<typeof useAutoScroll>
  speed: ReturnType<typeof useSpeedReading>
  step: (direction: Direction, by: PageStep['by']) => void
  tapPage: OnTap
  ribbonFor: (page: ReaderView) => React.ReactNode
  onFootnote: (footnote: FootnoteAt) => void
  onShowContents: () => void
  actions: ReaderActionsProps
  runCode: { open: (target: RunTarget | null) => void } | null
  runTarget: RunTarget | null
  runAccessLevel: ReturnType<typeof runAccess>
  runEdits: ReturnType<typeof useRunEdits>
  runSession: ReturnType<typeof useRunSession>
  onCloseRun: () => void
  picture: ReturnType<typeof usePictureLinks>['picture']
  onClosePicture: () => void
}) {
  return (
    <div className={cn('relative min-w-0 flex-1', !spread.layout && 'pb-[calc(60px+var(--player-h)+40px)]')}>
      <ReaderFloatingControls
        onShowContents={onShowContents}
        askButtonRef={readerAsk.buttonRef}
        askOpen={prefs.askOpen}
        notesOpen={readerNotes.open}
        fullscreen={fullscreen}
        actions={actions}
      />

      <ReadElsewhere view={view} signedIn={signedIn} embedded={embedded} />
      <RecapOffer
        view={view}
        signedIn={signedIn}
        online={online}
        offline={offline}
        embedded={embedded}
        onRecap={readerAsk.recap}
      />
      <RunCodeContext.Provider value={runCode}>
        {scrollMode ? (
          <ScrollColumn
            view={view}
            areaRef={readingArea}
            onRoot={onRoot}
            onFootnote={(path, id) => onFootnote({ kind: 'paged', path, id })}
            corner={ribbonFor}
            onPages={setColumnPages}
            intent={columnIntent}
            handle={column}
          />
        ) : (
          <Page
            view={view}
            turn={turn}
            onFootnote={(id) => onFootnote({ kind: 'paged', path: view.canonicalPath, id })}
            onSwipe={(direction) => !readerNotes.writing && step(direction, 'page')}
            onTap={tapPage}
            areaRef={readingArea}
            onRoot={onRoot}
            corner={ribbonFor(view)}
            spread={spread.layout}
            vertical={vertical}
          />
        )}
      </RunCodeContext.Provider>
      {signedIn && !offline && !embedded && (
        <InkStrips
          links={readerNotes.notes.links}
          roots={roots}
          views={mounted}
          pageColor={readerNotes.notes.pageColor}
          bookTitle={view.book.title}
          writer={readerNotes.writer}
          canWrite={readerNotes.enabled}
          openBeside={readerNotes.openBeside}
          onOpenNote={readerNotes.openStripNote}
          onReveal={readerNotes.revealStrip}
          onStayed={() => intent.send({ type: 'turnFailed' })}
        />
      )}
      {(!offline || marksOffline) && (
        <SelectionToolbar
          area={readingArea}
          rootOf={rootOf}
          highlighting={!embedded}
          onAsk={offline ? undefined : readerAsk.askAbout}
          onExplain={offline ? undefined : readerAsk.explain}
          explainDisabled={readerAsk.busy}
          onHighlight={readerHighlights.highlightSelection}
          onReadAloud={narration.canReadAloud ? narration.readAloudFrom : undefined}
          listensAt={embedded ? undefined : narration.listensAt}
          onListen={narration.listenFrom}
          lang={view.book.language}
          onLookUp={
            embedded || offline
              ? undefined
              : (selected) => {
                  document.getSelection()?.removeAllRanges()
                  lookup.open(selected, positionOf((selected.path ? viewFor(selected.path) : null) ?? view))
                }
          }
          onWrite={readerNotes.enabled ? readerNotes.writeBelowSelection : undefined}
        />
      )}

      {prefs.ruler && (
        <ReadingRuler band={freeBand} lineHeight={prefs.fontSize * LEADING_VALUES[prefs.leading]} vertical={vertical} />
      )}
      <AutoScrollBar scroller={autoScroll} />
      <SpeedReader
        open={speed.active}
        source={speed.source}
        lang={view.book.language}
        dir={view.book.direction}
        atBookEnd={speed.atBookEnd}
        onNextPage={speed.nextPage}
        onClose={speed.close}
      />
      <SideArrows
        view={view}
        progression={progression}
        vertical={vertical}
        step={(direction) => step(direction, 'page')}
        more={spread.more}
      />
      <PictureViewer picture={picture} onClose={onClosePicture} />
      <RunDialog
        target={runTarget}
        access={runAccessLevel}
        edits={runEdits}
        session={runSession}
        onClose={onCloseRun}
      />
    </div>
  )
}

function ReaderSheets({
  view,
  signedIn,
  offline,
  desktop,
  tocOpen,
  onTocOpenChange,
  tocTabs,
  highlights,
  readerHighlights,
  lookup,
  openNote,
  onCloseFootnote,
  readerAsk,
  readerNotes,
}: {
  view: ReaderView
  signedIn: boolean
  offline: boolean
  desktop: boolean
  tocOpen: boolean
  onTocOpenChange: (open: boolean) => void
  tocTabs: Omit<React.ComponentProps<typeof ContentsDrawer>, 'view' | 'open' | 'onOpenChange'>
  highlights: ReturnType<typeof useHighlights>
  readerHighlights: ReturnType<typeof useReaderHighlights>
  lookup: ReturnType<typeof useLookup>
  openNote: OpenNote | undefined
  onCloseFootnote: () => void
  readerAsk: ReturnType<typeof useReaderAsk>
  readerNotes: ReturnType<typeof useReaderNotes>
}) {
  const { t } = useLingui()
  return (
    <>
      <ContentsDrawer view={view} open={tocOpen && !desktop} onOpenChange={onTocOpenChange} {...tocTabs} />
      <ReaderHighlightPopover
        view={view}
        offline={offline}
        highlights={highlights}
        readerHighlights={readerHighlights}
        readerAsk={readerAsk}
        readerNotes={readerNotes}
      />
      <LookupCard
        lookup={lookup}
        signedIn={signedIn}
        bookLang={view.book.language}
        tone={view.book.tone}
        desktop={desktop}
        currentHref={view.canonicalPath}
        explainDisabled={readerAsk.busy}
        onExplain={(term, quote) => {
          lookup.dispatch({ type: 'close' })
          readerAsk.askAction('define', quote, t`What does “${term}” mean here?`)
        }}
      />
      <FootnoteSheet
        tone={view.book.tone}
        lang={view.book.language}
        direction={view.book.direction}
        note={openNote}
        onClose={onCloseFootnote}
      />
      <AskSheet open={readerAsk.sheetOpen && !offline} onOpenChange={readerAsk.setAskSheetOpen} tone={view.book.tone}>
        <AskPanel
          {...readerAsk.panelProps}
          heading={<Drawer.Title className="font-display text-[16px] font-semibold">{t`Ask this book`}</Drawer.Title>}
          onClose={() => readerAsk.setAskSheetOpen(false)}
          onNavigate={() => readerAsk.setAskSheetOpen(false)}
        />
      </AskSheet>
      <NotesSheet
        open={readerNotes.sheetOpen && !desktop && readerNotes.enabled}
        onOpenChange={readerNotes.setSheetOpen}
        finalFocus={() => !readerNotes.sheetOpensPaper.current}
        tone={view.book.tone}
      >
        <NotesPanel
          {...readerNotes.panelProps}
          inText={readerNotes.inText}
          heading={
            <Drawer.Title className="font-display text-[16px] font-semibold">{t`Handwritten notes`}</Drawer.Title>
          }
          onClose={() => readerNotes.setSheetOpen(false)}
          onNavigate={() => readerNotes.setSheetOpen(false)}
          view={readerNotes.sheetView}
          onView={readerNotes.setSheetView}
          notesOpenHere={false}
        />
      </NotesSheet>
    </>
  )
}

function ReaderRightPanels({
  offline,
  readerAsk,
  readerNotes,
}: {
  offline: boolean
  readerAsk: ReturnType<typeof useReaderAsk>
  readerNotes: ReturnType<typeof useReaderNotes>
}) {
  const { t } = useLingui()
  return (
    <>
      {!offline && (
        <aside
          aria-label={t`Ask this book`}
          data-chrome
          className="sticky top-[var(--site-nav-h)] z-20 hidden h-[calc(100dvh-var(--site-nav-h)-var(--player-h))] w-[380px] shrink-0 flex-col border-l border-r-line bg-r-page min-[900px]:ask-open:flex embed:hidden!"
        >
          <AskPanel
            {...readerAsk.panelProps}
            heading={<h2 className="font-display text-[16px] font-semibold">{t`Ask this book`}</h2>}
            onClose={readerAsk.toggle}
            textareaRef={readerAsk.boxRef}
          />
        </aside>
      )}
      {readerNotes.panelOpen && (
        <aside
          ref={readerNotes.panelRef}
          tabIndex={-1}
          aria-label={t`Handwritten notes`}
          data-chrome
          data-testid="reader-notes-panel"
          className={cn(
            'sticky top-[var(--site-nav-h)] z-20 flex h-[calc(100dvh-var(--site-nav-h)-var(--player-h))] shrink-0 flex-col border-l border-r-line bg-r-page outline-none',
            readerNotes.panelView.kind === 'list' || readerNotes.panelView.kind === 'attach'
              ? 'w-[380px]'
              : 'w-[440px]',
          )}
        >
          <NotesPanel
            {...readerNotes.panelProps}
            inText={readerNotes.inText}
            heading={<h2 className="font-display text-[16px] font-semibold">{t`Handwritten notes`}</h2>}
            onClose={readerNotes.close}
            view={readerNotes.panelView}
            onView={readerNotes.setPanelView}
          />
        </aside>
      )}
    </>
  )
}

function ReaderHighlightPopover({
  view,
  offline,
  highlights,
  readerHighlights,
  readerAsk,
  readerNotes,
}: {
  view: ReaderView
  offline: boolean
  highlights: ReturnType<typeof useHighlights>
  readerHighlights: ReturnType<typeof useReaderHighlights>
  readerAsk: ReturnType<typeof useReaderAsk>
  readerNotes: ReturnType<typeof useReaderNotes>
}) {
  const { t, i18n } = useLingui()
  const toast = useToast()
  const item = readerHighlights.popoverItem
  return (
    <HighlightPopover
      item={item}
      rect={readerHighlights.popover?.rect ?? null}
      tone={view.book.tone}
      onClose={readerHighlights.closePopover}
      onColor={(color) => item && highlights.recolor(item.key, color)}
      onStyle={(style) => item && highlights.restyle(item.key, style)}
      onNote={() => readerHighlights.editPopoverItem()}
      onTags={() => readerHighlights.editPopoverItem({ tags: true })}
      drawnNote={
        readerNotes.enabled && item
          ? {
              exists: readerNotes.notes.links.some((link) => link.highlightId === item.id),
              onOpen: () => {
                readerHighlights.closePopover()
                readerNotes.openDrawnNote(item.id)
              },
            }
          : undefined
      }
      onMakeCard={offline ? undefined : () => readerHighlights.editPopoverItem({ card: true })}
      onAsk={offline ? undefined : readerHighlights.sendPopoverQuote(readerAsk.askAbout)}
      onExplain={offline ? undefined : readerHighlights.sendPopoverQuote(readerAsk.explain)}
      explainDisabled={readerAsk.busy}
      onCopy={async () => {
        const text = item?.text ?? ''
        readerHighlights.closePopover()
        try {
          await navigator.clipboard.writeText(text)
          toast(t`Copied`)
        } catch {
          toast(t`Couldn’t copy the passage`)
        }
      }}
      onShareImage={
        offline
          ? undefined
          : () => {
              readerHighlights.closePopover()
              if (item)
                void shareHighlightImage(
                  { id: item.id, title: view.book.title },
                  browserShareDeps(toast, (message) => i18n._(message)),
                )
            }
      }
      onDelete={() => {
        readerHighlights.closePopover()
        if (item) void highlights.remove(item.key)
      }}
    />
  )
}

/** Manages speed reading's active page, page-turn fallback, and focus return to the Settings trigger that opened it. */
function useSpeedReading({
  roots,
  viewFor,
  textInView,
  goTo,
  revealRange,
}: {
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  textInView: () => { href: string; root: HTMLElement; first: number | null } | null
  goTo: (target: NavTarget, direction: Turn) => Promise<boolean>
  revealRange: RevealRange
}) {
  /** The page speed reading reads, the offset it starts from, and the Settings button it was opened from. */
  const [speedReading, setSpeedReading] = useState<{
    href: string
    from: number
    opener: 'toolbar' | 'floating'
  } | null>(null)
  /** Where focus goes once speed reading has closed: the Settings button it was opened from. */
  const speedOpener = useRef<'toolbar' | 'floating' | null>(null)

  /** Opens speed reading on the page in view, at the first word on screen (see textInView). */
  const open = (opener: 'toolbar' | 'floating') => {
    const inView = textInView()
    if (inView) setSpeedReading({ href: inView.href, from: inView.first ?? 0, opener })
  }
  const speedRoot = speedReading ? (roots.get(speedReading.href) ?? null) : null
  const speedView = speedReading ? viewFor(speedReading.href) : null
  const source = useMemo(
    () =>
      speedReading && speedRoot && speedView
        ? { root: speedRoot, href: speedReading.href, from: speedReading.from }
        : null,
    [speedReading, speedRoot, speedView],
  )
  /**
   * Turns to the page after the one read, and reads it from its start once it is laid out. A turn refused or failed,
   * as offline, goes back to the page's last word, so its end, and Next page, show again.
   */
  const nextPage = () => {
    const next = speedView ? nextPageHref(speedView.nav.next) : null
    if (!speedReading || !speedView || !next) return
    const left = { ...speedReading, from: Number.POSITIVE_INFINITY }
    setSpeedReading({ ...speedReading, href: next, from: 0 })
    void goTo(speedView.nav.next, turnFor('next')).then((went) => {
      if (!went) setSpeedReading((current) => (current?.href === next ? left : current))
    })
  }
  /** Closes speed reading, leaving the last word shown a third of the way down the screen, or in its spread. */
  const close = (last: ShownWord | null) => {
    speedOpener.current = speedReading?.opener ?? null
    setSpeedReading(null)
    const range = last?.root.isConnected ? rangeFor(readPage(last.root), last.start, last.end) : null
    if (range) revealRange(range, 'third')
  }
  useEffect(() => {
    const opener = speedOpener.current
    if (speedReading || !opener) return
    speedOpener.current = null
    document
      .querySelector<HTMLElement>(`[data-testid="reader-settings"][data-where="${opener}"]`)
      ?.focus({ preventScroll: true })
  }, [speedReading])

  return {
    active: speedReading !== null,
    source,
    atBookEnd: speedView?.nav.next.kind === 'end',
    open,
    nextPage,
    close,
  }
}

/** Manages the Ask panel, mobile sheet, voice input, quote state, focus handoff, and quick actions. */
function useReaderAsk({
  view,
  signedIn,
  desktop,
  askOpen,
  update,
  onCloseNotes,
  highlightPages,
}: {
  view: ReaderView
  signedIn: boolean
  desktop: boolean
  askOpen: boolean
  update: (patch: Partial<ReaderPrefs>) => void
  onCloseNotes: () => void
  highlightPages: readonly number[]
}) {
  const { i18n } = useLingui()
  const [askSheetOpen, setAskSheetOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const boxRef = useRef<HTMLTextAreaElement>(null)
  const focusTarget = useRef<'box' | 'button' | null>(null)
  const [askQuote, setAskQuote] = useState<string | null>(null)
  const panelOpen = desktop && askOpen
  const sheetOpen = askSheetOpen && !desktop
  const ask = useAsk(view.book.slug, positionOf(view), { signedIn, active: panelOpen || sheetOpen })
  const askVoice = useAskVoice({
    ask,
    lang: view.book.language,
    privateBook: isPrivateBookSlug(view.book.slug),
    active: panelOpen || sheetOpen,
    send: (text, conversation) => {
      void ask.ask(text, askQuote, { spoken: true, conversation })
      setAskQuote(null)
    },
  })

  const toggle = () => {
    if (!desktop) {
      setAskSheetOpen(true)
      return
    }
    focusTarget.current = askOpen ? 'button' : 'box'
    if (!askOpen) onCloseNotes()
    update({ askOpen: !askOpen })
  }
  const open = () => {
    if (!desktop) {
      setAskSheetOpen(true)
      return
    }
    if (askOpen) boxRef.current?.focus()
    else {
      focusTarget.current = 'box'
      onCloseNotes()
      update({ askOpen: true })
    }
  }
  const askAbout = (quote: string) => {
    setAskQuote(quote)
    open()
  }
  const askAction = (action: 'explain' | 'define', quote: string, question: string) => {
    if (!signedIn) return askAbout(quote)
    open()
    void ask.ask(question, quote, { action })
  }
  const explain = (quote: string) => askAction('explain', quote, i18n._(EXPLAIN_QUESTION))
  /**
   * The recap offer's Recap: Ask's own recap, sent with the pages up to here as the offer says, even when the whole
   * book is on for this book's Ask. While Ask is still answering, `ask` ignores it.
   */
  const recap = () => {
    open()
    void ask.ask(i18n._(RECAP_QUESTION), null, { action: 'recap', upToPage: true })
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the panel opens or closes
  useEffect(() => {
    const target = focusTarget.current
    focusTarget.current = null
    if (target === 'box') boxRef.current?.focus()
    else if (target === 'button') buttonRef.current?.focus()
  }, [panelOpen])

  const panelProps = {
    place: askPlaceOf(view),
    signedIn,
    ask,
    voice: askVoice,
    currentHref: view.canonicalPath,
    quote: askQuote,
    onClearQuote: () => setAskQuote(null),
    highlightPages,
  }

  return {
    toggle,
    askAbout,
    askAction,
    explain,
    recap,
    busy: ask.busy,
    askSheetOpen,
    sheetOpen,
    setAskSheetOpen,
    buttonRef,
    boxRef,
    panelProps,
  }
}

/** Manages in-text ink-strip writing, strip reveal scrolling, and paragraph link resolution. */
function useNotesInText({
  view,
  enabled,
  desktop,
  notes,
  roots,
  viewFor,
  pageRoot,
  spread,
  reduce,
  blockInView,
  stopFollowing,
  follow,
  openInPanel,
  closeSheetFor,
}: {
  view: ReaderView
  enabled: boolean
  desktop: boolean
  notes: ReturnType<typeof useHandwrittenNotes>
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  pageRoot: HTMLElement | null
  spread: { layout: SpreadLayout | null; revealRange: RevealRange }
  reduce: boolean
  blockInView: () => TextPlace | null
  stopFollowing: () => void
  follow: (chapter: string | null) => void
  openInPanel: (note: NoteToOpen) => void
  closeSheetFor: (paper: boolean) => void
}) {
  const router = useRouter()
  const writer = useOpenStrip({
    links: notes.links,
    reload: notes.reload,
    roots,
    viewFor,
    onOpenNote: (noteId) => {
      if (desktop) openInPanel({ kind: 'note', id: noteId })
      else void router.navigate({ to: '/account/notes/$id', params: { id: noteId } })
    },
  })
  const writing = writer.open !== null
  /** Writing in the text stops following the voice, whose next page turn would take the strip away; it goes on. */
  useEffect(() => {
    if (!writing) return
    stopFollowing()
    follow(null)
  }, [writing, stopFollowing, follow])

  /**
   * Brings a strip into view: in two columns the spread holding it, which growing may have moved it out of; otherwise
   * the window scrolls as little as shows it, and for one that has grown only when it is off screen, so the paper
   * doesn't move under the pen between strokes.
   */
  const revealStrip = (strip: HTMLElement, why: 'opened' | 'grown') => {
    const range = document.createRange()
    range.selectNodeContents(strip)
    spread.revealRange(range, null)
    const by = spread.layout ? 0 : stripScroll(strip.getBoundingClientRect(), why)
    if (by !== 0) window.scrollBy({ top: by, behavior: reduce ? 'auto' : 'smooth' })
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: a page drawn again (`view`) may have other blocks
  const hasBlocks = useMemo(() => pageRoot !== null && textBlocks(pageRoot).length > 0, [pageRoot, view])
  const inText: NotesInText | undefined =
    enabled && hasBlocks
      ? {
          onWrite: () => {
            const place = blockInView()
            closeSheetFor(place !== null)
            if (place) writer.write(null, place)
          },
          placeInView: () => {
            const place = blockInView()
            const root = place && roots.get(place.path)
            const page = place && viewFor(place.path)
            return root && page ? paragraphLink(page, root, place.start) : null
          },
          writing: writer.open?.noteId ?? null,
          onGoToWriting: () => {
            closeSheetFor(true)
            document.querySelector<HTMLElement>(WRITING)?.focus()
          },
        }
      : undefined

  /** Opens paper below the block that holds the selection's last character. */
  const writeBelowSelection = (end: number, path: string) => {
    document.getSelection()?.removeAllRanges()
    const root = roots.get(path)
    const block = root && blockAt(root, end - 1)
    if (block) writer.write(null, { path, start: block.start })
  }

  return { writer, writing, inText, revealStrip, writeBelowSelection }
}

/** Manages handwritten notes panel, phone sheet, and in-text ink-strip writing state. */
function useReaderNotes({
  view,
  signedIn,
  online,
  offline,
  embedded,
  desktop,
  askOpen,
  update,
  roots,
  viewFor,
  pageRoot,
  spread,
  reduce,
  highlightItems,
  blockInView,
  stopFollowing,
  follow,
}: {
  view: ReaderView
  signedIn: boolean
  online: boolean
  offline: boolean
  embedded: boolean
  desktop: boolean
  askOpen: boolean
  update: (patch: Partial<ReaderPrefs>) => void
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  pageRoot: HTMLElement | null
  spread: { layout: SpreadLayout | null; revealRange: RevealRange }
  reduce: boolean
  highlightItems: readonly HighlightItem[]
  blockInView: () => TextPlace | null
  stopFollowing: () => void
  follow: (chapter: string | null) => void
}) {
  const router = useRouter()
  /**
   * Handwritten notes need the server: signed in, online, and not in an offline copy or an embed. The panel's open
   * state is the reader's own, not a saved setting, so it never comes back by itself after a reload.
   */
  const enabled = signedIn && online && !offline && !embedded
  const notes = useHandwrittenNotes(view.book.slug, view.canonicalPath, enabled)
  const [open, setOpen] = useState(false)
  /** The list, or the note open beside the page, which stays open as the pages turn. */
  const [panelView, setPanelView] = useState<PanelView>({ kind: 'list' })
  const [sheetOpen, setSheetOpen] = useState(false)
  /** What the phone's sheet shows: the list, or the notes to attach one of. A note opens on its own page there. */
  const [sheetView, setSheetView] = useState<PanelView>({ kind: 'list' })
  /**
   * The panel stays open, with any note in it, when the connection drops: its editor keeps the strokes and retries,
   * as the note's own page does. Only the button, and loading the list, need the connection.
   */
  const panelOpen = desktop && open && signedIn && !offline && !embedded
  const here = notes.split.here.length > 0
  /** Whether the notes shown in the text are in it, or there will be none, so nothing is left to move its lines. */
  const settled = !enabled || notes.state !== 'loading'
  /** The note open beside the page, which its strip in the text doesn't open a second time. */
  const openBeside = panelOpen && panelView.kind === 'note' ? panelView.id : null
  const panelRef = useRef<HTMLElement>(null)
  /** Whether the phone's sheet closes for paper in the text, which takes focus, rather than back to its button. */
  const sheetOpensPaper = useRef(false)

  const close = () => {
    setOpen(false)
    setPanelView({ kind: 'list' })
  }
  /** Opens or closes the notes: beside the page on a wide screen, where they take Ask's place, or in a sheet. */
  const toggle = () => {
    if (!desktop) {
      setSheetView({ kind: 'list' })
      sheetOpensPaper.current = false
      setSheetOpen(true)
      return
    }
    if (!open && askOpen) update({ askOpen: false })
    setOpen(!open)
    setPanelView({ kind: 'list' })
  }
  /** Opens a note beside the page, in Ask's place, or goes to it when it is open there, with any change unsaved. */
  const openInPanel = (note: NoteToOpen) => {
    if (note.kind === 'note' && note.id === openBeside) {
      panelRef.current?.focus()
      return
    }
    if (askOpen) update({ askOpen: false })
    setOpen(true)
    setPanelView(panelViewOf(note))
  }
  /**
   * Opens the handwritten note drawn from a saved highlight, or a new one attached to it: beside the page on a wide
   * screen, and on the note's own page on a narrow one, where drawing in a sheet would fight its swipe to close.
   */
  const openDrawnNote = (highlightId: string) => {
    const noteId = notes.links.find((link) => link.highlightId === highlightId)?.noteId
    if (!desktop) {
      if (noteId) void router.navigate({ to: '/account/notes/$id', params: { id: noteId } })
      else
        void router.navigate({
          to: '/account/notes/new',
          search: newNoteSearch(view.book.slug, { highlight: highlightId }),
        })
      return
    }
    openInPanel(
      noteId ? { kind: 'note', id: noteId } : { kind: 'new', link: { book: view.book.slug, highlight: highlightId } },
    )
  }
  /** Opens a note shown in the text beside the page on a wide screen; its link opens its own page on a narrow one. */
  const openStripNote = (noteId: string, event: React.MouseEvent) => {
    if (!desktop || !isPlainClick(event)) return
    event.preventDefault()
    openInPanel({ kind: 'note', id: noteId })
  }
  const closeSheetFor = (paper: boolean) => {
    sheetOpensPaper.current = paper
    setSheetOpen(false)
  }
  const { writer, writing, inText, revealStrip, writeBelowSelection } = useNotesInText({
    view,
    enabled,
    desktop,
    notes,
    roots,
    viewFor,
    pageRoot,
    spread,
    reduce,
    blockInView,
    stopFollowing,
    follow,
    openInPanel,
    closeSheetFor,
  })
  const panelProps = {
    notes,
    newNote: newNoteSearch(view.book.slug, positionOf(view)),
    bookTitle: view.book.title,
    highlightColor: (id: string) => highlightItems.find((item) => item.id === id)?.color,
  }

  return {
    notes,
    enabled,
    here,
    settled,
    open,
    panelOpen,
    panelView,
    setPanelView,
    sheetOpen,
    setSheetOpen,
    sheetView,
    setSheetView,
    openBeside,
    panelRef,
    sheetOpensPaper,
    writer,
    writing,
    inText,
    panelProps,
    toggle,
    close,
    openDrawnNote,
    openStripNote,
    revealStrip,
    writeBelowSelection,
  }
}

/** Manages highlight painting, click hit-testing, selection creation, and popover editing state. */
function useReaderHighlights({
  view,
  highlights,
  roots,
  viewFor,
  readingArea,
  showTocTab,
}: {
  view: ReaderView
  highlights: ReturnType<typeof useHighlights>
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  readingArea: React.RefObject<HTMLDivElement | null>
  showTocTab: (tab: TocTab) => void
}) {
  const { t } = useLingui()
  const toast = useToast()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [popover, setPopover] = useState<{ key: string; rect: DOMRect } | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const ranges = useRef<{ key: string; range: Range }[]>([])

  const itemsOn = useCallback(
    (path: string) => highlights.items.filter((h) => h.place?.pageHref === path),
    [highlights.items],
  )
  const pageItems = useMemo(() => itemsOn(view.canonicalPath), [itemsOn, view.canonicalPath])
  const highlightPages = useMemo(
    () =>
      highlights.items.flatMap((h) =>
        h.place && h.status !== 'missing' && h.place.chapterIndex === view.chapterIndex ? [h.place.page] : [],
      ),
    [highlights.items, view.chapterIndex],
  )
  const popoverKey = popover?.key ?? null
  useEffect(() => {
    const pages = [...roots].flatMap(([path, el]) =>
      viewFor(path) ? [{ page: readPage(el), items: itemsOn(path) }] : [],
    )
    ranges.current = paintPages(pages, popoverKey, flash)
  }, [roots, viewFor, itemsOn, popoverKey, flash])
  useEffect(() => clearPaint, [])

  const popoverItem = (popover && highlights.items.find((h) => h.key === popover.key)) || null
  const closePopover = useCallback(() => setPopover(null), [])
  const openPopover = useCallback((key: string) => {
    const rect = paintedRect(ranges.current, key)
    if (rect) setPopover({ key, rect })
  }, [])
  const openHighlights = (next: Editing | null) => {
    showTocTab('highlights')
    setEditing(next)
  }
  /** Closes the popover and hands its passage, as a quote no longer than Ask takes, to `send`. */
  const sendPopoverQuote = (send: (quote: string) => void) => () => {
    const quote = popoverItem ? [...popoverItem.text.replace(/\s+/g, ' ')].slice(0, QUOTE_MAX).join('') : null
    setPopover(null)
    if (quote) send(quote)
  }
  /** Closes the popover and opens its highlight in the Highlights tab, at its note, or at its tags or a new card. */
  const editPopoverItem = (at: Pick<Editing, 'tags' | 'card'> = {}) => {
    setPopover(null)
    if (popoverItem) openHighlights({ key: popoverItem.key, focus: true, ...at })
  }
  const highlightSelection = (passage: Selected, withNote: boolean, path: string) => {
    document.getSelection()?.removeAllRanges()
    if (highlights.state === 'signed_out') {
      openHighlights(null)
      return
    }
    const page = viewFor(path)
    if (!page) return
    const twin = itemsOn(path).find((h) => h.place?.start === passage.start && h.place?.end === passage.end)
    if (twin) {
      if (withNote) openHighlights({ key: twin.key, focus: true })
      else openPopover(twin.key)
      return
    }
    const key = highlights.create(newHighlight(page, passage))
    if (withNote) openHighlights({ key, focus: true })
    else {
      toast(t`Highlighted`)
      document.getElementById('reader-content')?.focus({ preventScroll: true })
    }
  }

  useEffect(() => {
    const area = readingArea.current
    if (!area) return
    const onClick = (event: MouseEvent) => {
      if (document.getSelection()?.isCollapsed === false) return
      if ((event.target as HTMLElement).closest?.('a, button, input, textarea, [data-run-layer], [data-ink-strip]'))
        return
      const key = hitTest(ranges.current, event.clientX, event.clientY)
      if (key) openPopover(key)
    }
    area.addEventListener('click', onClick)
    return () => area.removeEventListener('click', onClick)
  }, [readingArea, openPopover])

  return {
    editing,
    setEditing,
    popover,
    popoverItem,
    closePopover,
    setFlash,
    ranges,
    pageItems,
    highlightPages,
    highlightSelection,
    sendPopoverQuote,
    editPopoverItem,
  }
}

interface ReaderSettingsProps {
  tone: ReaderView['book']['tone']
  prefs: ReaderPrefs
  update: (patch: Partial<ReaderPrefs>) => void
  syncs: boolean
  offersRecap: boolean
  ownFont: OwnFontView
  openWhere: 'toolbar' | 'floating' | null
  onOpenWhereChange: (where: 'toolbar' | 'floating' | null) => void
  onClosed: () => void
  playing: boolean
  twoColumns: boolean
  verticalBook: boolean
  onAutoScroll: () => void
  onSpeedRead: (where: 'toolbar' | 'floating') => void
}

/** The Settings popover and its trigger button, marked by `where` so focus returns after speed reading. */
function ReaderSettingsPopover({ where, ...props }: ReaderSettingsProps & { where: 'toolbar' | 'floating' }) {
  const { t } = useLingui()
  return (
    <SettingsPopover
      tone={props.tone}
      prefs={props.prefs}
      update={props.update}
      showPanel={where === 'floating'}
      syncs={props.syncs}
      offersRecap={props.offersRecap}
      ownFont={props.ownFont}
      open={props.openWhere === where}
      onOpenChange={(open) => props.onOpenWhereChange(open ? where : null)}
      onClosed={props.onClosed}
      trigger={
        <button
          type="button"
          data-testid="reader-settings"
          data-where={where}
          className="inline-flex h-11 items-center gap-2 rounded-full border border-r-line bg-r-paper/90 eink:bg-r-paper px-3.5 text-[13.5px] text-r-ink shadow-sm backdrop-blur transition hover:border-r-accent/50 eink:h-12"
        >
          <span className="font-serif text-[16px]" aria-hidden>
            {t({
              message: 'Aa',
              comment: 'A sample of the book’s text on the reading settings button: a capital and a small letter',
            })}
          </span>
          <span className="max-sm:sr-only">{t`Settings`}</span>
        </button>
      }
      playing={props.playing}
      twoColumns={props.twoColumns}
      verticalBook={props.verticalBook}
      onAutoScroll={props.onAutoScroll}
      onSpeedRead={() => props.onSpeedRead(where)}
    />
  )
}

function NotesChromeButton({
  where,
  enabled,
  notesHere,
  expanded,
  onClick,
}: {
  where: 'toolbar' | 'floating'
  enabled: boolean
  notesHere: boolean
  expanded: boolean
  onClick: () => void
}) {
  const { t } = useLingui()
  if (!enabled) return null
  return (
    <IconButton
      label={notesHere ? t`Handwritten notes, some on this page` : t`Handwritten notes`}
      data-testid="reader-notes"
      onClick={onClick}
      expanded={expanded}
      bordered={where === 'floating'}
      dot={notesHere}
    >
      <PenLine className="size-[18px]" />
    </IconButton>
  )
}

/** The strip open to write in, which takes focus as it opens. */
const WRITING = '[data-ink-strip="open"] > [role="group"]'

/** How far below the top of the window's free band a strip shows, clear of the phone's bar. */
const STRIP_CLEARANCE = 64

/**
 * How far to scroll to show a strip whose box is `box`: as little as shows all of it, its top first, or nothing for one
 * that has only grown and is still on screen in part.
 */
function stripScroll(box: DOMRect, why: 'opened' | 'grown'): number {
  const free = freeBand()
  const onScreen = box.bottom > free.top && box.top < free.bottom
  if (why === 'grown' && onScreen) return 0
  const above = box.top - free.top - STRIP_CLEARANCE
  const below = box.bottom - free.bottom + 12
  if (above < 0) return above
  return below > 0 ? Math.min(above, below) : 0
}

/** What a tap on the page is left to: links, controls and the code runner's layer. Footnote markers are buttons. */
const TAP_KEEPS = 'a, button, input, textarea, select, summary, label, [role="button"], [data-run-layer]'

function OfflineChip() {
  const { t } = useLingui()
  return (
    <span
      data-chrome
      data-testid="reader-offline"
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-r-line bg-r-paper/90 eink:bg-r-paper px-3 text-[13px] font-medium text-r-muted"
    >
      <CloudOff className="size-4" aria-hidden />
      {t`Offline`}
    </span>
  )
}

/** Where the painted highlight with this key starts on screen: its first line box, or its whole box. */
function paintedRect(ranges: readonly { key: string; range: Range }[], key: string): DOMRect | undefined {
  const range = ranges.find((r) => r.key === key)?.range
  return range?.getClientRects()[0] ?? range?.getBoundingClientRect()
}

function newHighlight(view: ReaderView, passage: Selected): NewHighlight {
  const position = positionOf(view)
  return {
    position,
    start: passage.start,
    end: passage.end,
    text: passage.text,
    place: {
      chapterIndex: view.chapterIndex,
      chapterTitle: view.chapterTitle,
      ...toStored(position),
      pageHref: view.canonicalPath,
      label: labelOf(view),
      position: view.nav.progress.position - 1,
      start: passage.start,
      end: passage.end,
    },
  }
}

const FLASH_MS = 2000
const FLASH_PULSES = [0, 400, 700, 1100, 1400]

/**
 * Brings the highlight a `#highlight-<id>` hash names on this page into view and flashes it, once per page and
 * highlight. `pageRoot` is null until the page is laid out, in one column or as spreads, with its notes in the text.
 */
function useHighlightArrival(
  path: string,
  pageItems: readonly HighlightItem[],
  pageRoot: HTMLElement | null,
  reduce: boolean,
  revealRange: RevealRange,
  setFlash: (key: string | null) => void,
) {
  const hash = useRouterState({ select: (s) => s.location.hash })
  const arrived = useRef<string | null>(null)
  useEffect(() => {
    const id = /^#?highlight-([0-9a-f-]{36})$/.exec(hash)?.[1]
    const item = id ? pageItems.find((h) => h.id === id) : undefined
    if (!item?.place || !pageRoot || arrived.current === `${path}#${item.id}`) return
    const range = rangeFor(readPage(pageRoot), item.place.start, item.place.end)
    if (!range) return
    arrived.current = `${path}#${item.id}`
    revealRange(range, 'third')
    const timers = (reduce ? [0] : FLASH_PULSES).map((at, i) =>
      window.setTimeout(() => setFlash(i % 2 === 0 ? item.key : null), at),
    )
    timers.push(window.setTimeout(() => setFlash(null), FLASH_MS))
    return () => {
      for (const t of timers) window.clearTimeout(t)
      setFlash(null)
    }
  }, [hash, pageItems, pageRoot, path, reduce, revealRange, setFlash])
}

/**
 * Turns to `href` while following read aloud or an audiobook: reveals it inside the scrolling column when it belongs
 * to the current chapter, or navigates via the router with `voiceTurned`/`voiceTurnFailed` intent.
 */
function turnForVoice({
  href,
  router,
  intent,
  column,
  dots,
  onBeforeNavigate,
}: {
  href: string
  router: ReturnType<typeof useRouter>
  intent: NavigationIntent
  column?: React.RefObject<ColumnHandle | null> | null
  dots?: readonly { href: string }[]
  onBeforeNavigate?: () => void
}): 'column' | Promise<void> {
  if (column?.current && dots?.some((dot) => dot.href === href)) {
    column.current.reveal(href, { scroll: false })
    return 'column'
  }
  onBeforeNavigate?.()
  intent.send({ type: 'voiceTurned' })
  return router.navigate({ href, replace: true }).catch(() => intent.send({ type: 'voiceTurnFailed' }))
}

/** Coordinates read-aloud, paired-audiobook listening, overlay clip loading, and voice/narration page following. */
function useReaderNarration({
  view,
  audio,
  embedded,
  offline,
  roots,
  viewFor,
  column,
  intent,
  reveal,
}: {
  view: ReaderView
  audio: AudiobookPlayer | null
  embedded: boolean
  offline: boolean
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  column: React.RefObject<ColumnHandle | null> | null
  intent: NavigationIntent
  reveal: RevealRange
}) {
  const voice = useVoiceOnPage({
    view,
    roots,
    viewFor,
    embedded,
    column,
    intent,
    reveal,
  })
  const overlayClips = useOverlayClips(view, audio, !embedded && !offline)
  const narrated = useNarratedClip(audio, overlayClips)
  const { canListen, listeningHere, listenHere, followed, follow } = useListenHere({
    view,
    audio,
    embedded,
    intent,
    byClip: narrated !== null,
  })
  const { listensAt, listenFrom } = useOverlayFollow({
    view,
    audio,
    clips: overlayClips,
    narrated,
    roots,
    viewFor,
    column,
    intent,
    followed,
    follow,
    reveal,
  })
  return {
    ...voice,
    canListen,
    listeningHere,
    listenHere,
    follow,
    listensAt,
    listenFrom,
  }
}

/**
 * Listen on a chapter the recording reads: plays where the listener last was when that is inside this chapter's
 * audio, or else the chapter's first part from its start. While this chapter's audio plays, it pauses instead.
 *
 * Listen also follows the narrator, as read aloud's `following` does: when the playing part moves on to another
 * chapter while the reader is still at the chapter that was playing, the reader turns to that chapter's first page.
 * Turning pages inside the chapter keeps following; leaving it by hand stops following until Listen is pressed again.
 * When the narration's sentences are known (`byClip`), `useOverlayFollow` turns to the sentence's page instead.
 */
function useListenHere({
  view,
  audio,
  embedded,
  intent,
  byClip,
}: {
  view: ReaderView
  audio: AudiobookPlayer | null
  embedded: boolean
  intent: NavigationIntent
  byClip: boolean
}) {
  const router = useRouter()
  const player = usePlayer()
  const tocHref = view.toc[view.chapterIndex]?.href ?? null
  const canListen = !embedded && tocHref !== null && !!audio?.episodes.some((e) => e.pageHref === tocHref)
  const onAudio = audio !== null && player.book?.slug === audio.book.slug
  const playingChapter = onAudio ? (player.current?.pageHref ?? null) : null
  const listeningHere = tocHref !== null && playingChapter === tocHref && player.playing
  /** The chapter the reader is following the narrator in, or null when not following. */
  const [followed, setFollowed] = useState<string | null>(null)

  const listenHere = () => {
    if (!audio || tocHref === null) return
    if (listeningHere) return player.toggle()
    const target = episodeForChapter(audio, tocHref, browserStorage())
    if (!target) return
    setFollowed(tocHref)
    if (onAudio && player.current?.id === target.episodeId) return player.toggle()
    if (target.from === 'saved') player.play(audio.book, audio.episodes, target.episodeId)
    else player.playAt(audio.book, audio.episodes, target.episodeId, 0)
  }

  /**
   * Arriving at another chapter than the followed one means the reader left it by hand, and ends following. Only the
   * reader's own moves count: a turn this hook makes moves `followed` first, and the page arrives later, once loaded.
   */
  const followedRef = useRef(followed)
  followedRef.current = followed
  useEffect(() => {
    if (followedRef.current !== null && tocHref !== followedRef.current) setFollowed(null)
  }, [tocHref])

  const byClipRef = useRef(byClip)
  byClipRef.current = byClip
  useEffect(() => {
    if (followed === null || playingChapter === null || playingChapter === followed) return
    setFollowed(playingChapter)
    if (byClipRef.current) return
    void turnForVoice({ href: playingChapter, router, intent })
  }, [playingChapter, followed, router, intent])

  return { canListen, listeningHere, listenHere, followed, follow: setFollowed }
}

/** Read-along clips loaded so far: by ebook chapter (every episode's), and by episode (in every ebook chapter). */
interface OverlayClips {
  byChapter: ReadonlyMap<number, OverlayClip[]>
  byEpisode: ReadonlyMap<string, OverlayClip[]>
}

const NO_CLIPS: OverlayClips = { byChapter: new Map(), byEpisode: new Map() }

/**
 * The read-along clips the reader needs, loaded once each, through the audiobook paired with the ebook: the chapter on
 * screen's, for "Listen from here", and the playing episode's, in every chapter it reads, for marking it, while the
 * paired audiobook is loaded in the player, which shares that request (`narratedClips`). Once the server says the pair
 * has none, it asks no more.
 */
function useOverlayClips(view: ReaderView, audio: AudiobookPlayer | null, enabled: boolean): OverlayClips {
  const player = usePlayer()
  const onAudio = audio !== null && player.book?.slug === audio.book.slug
  const episode = onAudio ? (player.current?.id ?? null) : null
  const book = view.book.slug
  const [loaded, setLoaded] = useState<{ book: string; clips: OverlayClips }>({ book, clips: NO_CLIPS })
  const asked = useRef<{ book: string; keys: Set<string>; none: boolean }>({ book, keys: new Set(), none: false })
  const chapter = view.chapterIndex
  useEffect(() => {
    if (!enabled || audio === null) return
    if (asked.current.book !== book) asked.current = { book, keys: new Set(), none: false }
    const ask = asked.current
    const loadOnce = (
      key: string,
      load: () => Promise<OverlayState>,
      merge: (clips: OverlayClips, next: OverlayClip[]) => OverlayClips,
    ) => {
      if (ask.none || ask.keys.has(key)) return
      ask.keys.add(key)
      /** Started in a promise, so a call that throws at once only means no clips, never a broken reader. */
      Promise.resolve()
        .then(load)
        .then(
          (state) => {
            if (state?.state === 'none') ask.none = true
            if (state?.state !== 'ready' || ask !== asked.current) return
            setLoaded((current) => ({
              book,
              clips: merge(current.book === book ? current.clips : NO_CLIPS, state.clips),
            }))
          },
          () => {},
        )
    }
    loadOnce(
      `chapter:${chapter}`,
      () => getOverlayClips({ data: { book, chapter } }),
      (clips, next) => ({ ...clips, byChapter: new Map(clips.byChapter).set(chapter, next) }),
    )
    if (episode !== null) {
      loadOnce(
        `episode:${episode}`,
        () => narratedClips(book, episode),
        (clips, next) => ({ ...clips, byEpisode: new Map(clips.byEpisode).set(episode, next) }),
      )
    }
  }, [enabled, audio, book, chapter, episode])
  return loaded.book === book ? loaded.clips : NO_CLIPS
}

/** The clip the paired audiobook is narrating, in whichever chapter of the ebook it is; null when none is. */
function useNarratedClip(audio: AudiobookPlayer | null, clips: OverlayClips): OverlayClip | null {
  const player = usePlayer()
  const current = audio !== null && player.book?.slug === audio.book.slug ? player.current : null
  return current ? clipAt(clips.byEpisode.get(current.id) ?? [], current.id, player.positionMs) : null
}

/**
 * Marks the sentence the paired audiobook is narrating, with read aloud's marker, when its page is on screen, and
 * while Listen is following turns to its page as the narration moves on (in the scrolling layout, scrolls it into
 * view). A page turned by hand ends following, as leaving the chapter does. The mark stays while paused, and goes
 * when the audiobook closes. Also "Listen from here": plays the audiobook from the clip at a place on a page.
 */
function useOverlayFollow({
  view,
  audio,
  clips,
  narrated,
  roots,
  viewFor,
  column,
  intent,
  followed,
  follow,
  reveal,
}: {
  view: ReaderView
  audio: AudiobookPlayer | null
  clips: OverlayClips
  narrated: OverlayClip | null
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  column: React.RefObject<ColumnHandle | null> | null
  intent: NavigationIntent
  followed: string | null
  follow: (chapter: string | null) => void
  /** Brings the narrated sentence into view. */
  reveal: RevealRange
}) {
  const router = useRouter()
  const player = usePlayer()
  const following = followed !== null
  const readingAloud = player.readAloud.book !== null
  const markRoot = narrated && viewFor(narrated.pageHref) ? (roots.get(narrated.pageHref) ?? null) : null

  const painted = useRef(false)
  useEffect(() => {
    if (!markRoot || !narrated) {
      /** Read aloud closes the audiobook as it starts, and paints the same marker: its mark is left alone. */
      if (painted.current && !readingAloud) paintSpeaking(null)
      painted.current = false
      return
    }
    const range = rangeFor(readPage(markRoot), narrated.start, narrated.end)
    paintSpeaking(range)
    painted.current = range !== null
    if (range && following) keepSpokenInView(range, reveal)
  }, [markRoot, narrated, following, reveal, readingAloud])
  useEffect(
    () => () => {
      if (painted.current) paintSpeaking(null)
    },
    [],
  )

  /** The page this hook last turned to, so its own arrival isn't taken for the reader's. */
  const turningTo = useRef<string | null>(null)
  const clipPage = narrated?.pageHref ?? null
  /**
   * Read through a ref, so only the narration moving on (or following starting) turns the page: a page the reader
   * turned to by hand must not send them back to the sentence's, before following ends.
   */
  const shownRef = useRef(view)
  shownRef.current = view
  useEffect(() => {
    const shown = shownRef.current
    if (!following || clipPage === null || clipPage === shown.canonicalPath || turningTo.current === clipPage) return
    turningTo.current = clipPage
    void turnForVoice({
      href: clipPage,
      router,
      intent,
      column,
      dots: shown.nav.dots,
      onBeforeNavigate: () => {
        const chapter = shown.toc.find(
          (entry) => clipPage === entry.href || clipPage.startsWith(`${entry.href}/`),
        )?.href
        if (chapter) follow(chapter)
      },
    })
  }, [following, clipPage, column, router, intent, follow])

  /** In the page layout, arriving at a page that is neither the sentence's nor this hook's turn was the reader's own. */
  const clipPageRef = useRef(clipPage)
  clipPageRef.current = clipPage
  const followingRef = useRef(following)
  followingRef.current = following
  const paged = column === null
  useEffect(() => {
    const path = view.canonicalPath
    if (!paged || !followingRef.current || clipPageRef.current === null) return
    if (path === turningTo.current || path === clipPageRef.current) return
    turningTo.current = null
    follow(null)
  }, [view.canonicalPath, paged, follow])
  useEffect(() => {
    if (!following) turningTo.current = null
  }, [following])
  const stopFollowing = useCallback(() => follow(null), [follow])
  useScrollAway(column !== null && following, stopFollowing)

  const clipsOn = (path: string) => clips.byChapter.get((viewFor(path) ?? view).chapterIndex) ?? []
  const listensAt = (path: string) => audio !== null && clipsOn(path).some((clip) => clip.pageHref === path)
  const listenFrom = (offset: number, path: string) => {
    const clip = clipFrom(clipsOn(path), path, offset)
    if (!audio || !clip) return
    document.getSelection()?.removeAllRanges()
    const page = viewFor(path) ?? view
    turningTo.current = null
    follow(page.toc[page.chapterIndex]?.href ?? null)
    player.playAt(audio.book, audio.episodes, clip.episode, clip.fromMs)
  }
  return { listensAt, listenFrom }
}

/**
 * Keeps the passage being spoken in view as it moves on: once it nears the top of the window, or the bars at its
 * foot, it is scrolled to the middle. While two columns show, the spread holding it is shown.
 */
function keepSpokenInView(range: Range, reveal: RevealRange) {
  const rect = range.getBoundingClientRect()
  reveal(range, rect.top < 80 || rect.bottom > window.innerHeight - 160 ? 'middle' : null)
}

const SCROLL_KEYS = new Set(['PageUp', 'PageDown', ' ', 'Home', 'End', 'ArrowUp', 'ArrowDown'])

/**
 * While `active`, the reader's own scrolling (a wheel, a touch drag or a scroll key, outside the sidebar and dialogs)
 * calls `stop`: in the scrolling layout, that is how a reader leaves what read aloud or the narration is following.
 */
function useScrollAway(active: boolean, stop: () => void) {
  useEffect(() => {
    if (!active) return
    const outside = (e: Event) => !(e.target as HTMLElement | null)?.closest?.('aside, [role="dialog"]')
    const onPointer = (e: Event) => {
      if (outside(e)) stop()
    }
    const onKey = (event: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return
      const el = event.target as HTMLElement | null
      if (el?.closest(TYPING_OR_DIALOG)) return
      if (event.key === ' ' && el?.closest('button, a, [role="button"], [role="slider"]')) return
      stop()
    }
    window.addEventListener('wheel', onPointer, { passive: true })
    window.addEventListener('touchmove', onPointer, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('wheel', onPointer)
      window.removeEventListener('touchmove', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [active, stop])
}

function useVoiceOnPage({
  view,
  roots,
  viewFor,
  embedded,
  column,
  intent,
  reveal,
}: {
  view: ReaderView
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  embedded: boolean
  column: React.RefObject<ColumnHandle | null> | null
  intent: NavigationIntent
  reveal: RevealRange
}) {
  const router = useRouter()
  const { readAloud } = usePlayer()
  const canReadAloud = readAloud.supported && !embedded
  const voiceOnBook = readAloud.book?.slug === view.book.slug
  const voiceHref = voiceOnBook ? (readAloud.page?.href ?? null) : null
  const voiceHere = voiceHref === view.canonicalPath
  const voiceRoot = voiceHref && viewFor(voiceHref) ? (roots.get(voiceHref) ?? null) : null
  const readingHere =
    (voiceHere && readAloud.status === 'playing') || (readAloud.status === 'loading' && voiceOnBook && !voiceHref)
  const readAloudHere = () => {
    if (voiceHere) {
      readAloud.setFollowing(true)
      readAloud.toggle()
      return
    }
    readAloud.start(view.book.slug, { kind: 'page', chapter: view.chapterIndex, position: positionOf(view) })
  }
  const readAloudFrom = (offset: number, path: string) => {
    document.getSelection()?.removeAllRanges()
    const page = viewFor(path) ?? view
    readAloud.start(page.book.slug, {
      kind: 'offset',
      chapter: page.chapterIndex,
      position: positionOf(page),
      offset,
    })
  }
  const followingRef = useRef(false)
  followingRef.current = voiceOnBook && readAloud.following
  const { setFollowing } = readAloud
  const stopFollowing = useCallback(() => {
    if (followingRef.current) setFollowing(false)
  }, [setFollowing])

  const utterance = readAloud.utterance
  const following = readAloud.following
  useEffect(() => {
    if (!voiceRoot || !utterance) {
      paintSpeaking(null)
      return
    }
    const range = rangeFor(readPage(voiceRoot), utterance.start, utterance.end)
    paintSpeaking(range)
    if (range && following) keepSpokenInView(range, reveal)
  }, [voiceRoot, utterance, following, reveal])
  useEffect(() => () => paintSpeaking(null), [])

  useEffect(() => {
    if (!voiceRoot || !utterance) {
      paintWord(null)
      return
    }
    const page = readPage(voiceRoot)
    const paint = (span: WordSpan) => paintWord(span && rangeFor(page, span.start, span.end))
    paint(wordMark.get())
    const unsubscribe = wordMark.subscribe(paint)
    return () => {
      unsubscribe()
      paintWord(null)
    }
  }, [voiceRoot, utterance])

  const turningTo = useRef<string | null>(null)
  useEffect(() => {
    if (!voiceHref || voiceHere || !following || readAloud.status !== 'playing') return
    if (turningTo.current === voiceHref) return
    turningTo.current = voiceHref
    const result = turnForVoice({ href: voiceHref, router, intent, column, dots: view.nav.dots })
    if (result !== 'column') {
      void result.finally(() => {
        if (turningTo.current === voiceHref) turningTo.current = null
      })
    }
  }, [voiceHref, voiceHere, following, readAloud.status, router, column, view.nav.dots, intent])
  useEffect(() => {
    if (!following) turningTo.current = null
  }, [following])

  useScrollAway(column !== null && following && voiceOnBook, stopFollowing)

  const voicePlacesPage = useCallback((href: string) => followingRef.current && voiceHref === href, [voiceHref])

  return { canReadAloud, readingHere, readAloudHere, readAloudFrom, stopFollowing, voicePlacesPage }
}

/**
 * Brings a passage into view: while spreads show, the one holding it; otherwise the window, scrolled to put it
 * a third of the way down or in the middle, or left where it is when `at` is null.
 */
type RevealRange = (range: Range, at: 'third' | 'middle' | null) => void

/** Where the window's free band ends: the page bar's top, or the window's foot in fullscreen, where the bar hides. */
function bandBottom(): number {
  const bar = document.querySelector('[data-testid="reader-page-nav"]')?.getBoundingClientRect()
  return bar && bar.height > 0 ? Math.min(window.innerHeight, bar.top) : window.innerHeight
}

/** The part of the window the bars leave free for the page, in viewport pixels. */
const freeBand = (): FreeBand => ({ top: bandTop(), bottom: bandBottom() })

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * The room kept on each side of a spread for the side arrows (PageNav), which reach a few pixels past the article's
 * side padding when it fills the reading area, so they never cover its text.
 */
const SIDE_ARROW_CLEARANCE = 8

/**
 * The spread the reading area has room for, or null. The free height runs from the article's top, as it lays out with
 * the window at scroll 0, to the page bar, less a spread's own top and bottom padding and the article's border. It
 * reads that padding as the constant, so measuring doesn't depend on whether a spread shows. The width keeps clear of
 * the side arrows. Vertical text always has room, for a screen as wide as its flow. Undefined while there's no article
 * to measure, as between two pages.
 */
function measureSpread(
  area: HTMLElement,
  { fontSize, measure, vertical }: { fontSize: number; measure: number; vertical: boolean },
): SpreadLayout | null | undefined {
  const article = area.querySelector('#reader-content')
  if (!article) return undefined
  const style = getComputedStyle(area)
  const box = getComputedStyle(article)
  const top = area.getBoundingClientRect().top + window.scrollY + px(style.paddingTop) + px(box.marginTop)
  const border = px(box.borderTopWidth) + px(box.borderBottomWidth)
  const room = bandBottom() - top - border
  if (vertical) {
    const flow = article.querySelector('.reader-vertical')
    return flow
      ? verticalScreen({ width: flow.clientWidth - px(getComputedStyle(flow).paddingRight), room })
      : undefined
  }
  const freeHeight = Math.floor(room - 2 * SPREAD_PADDING_Y)
  const areaWidth = area.clientWidth - px(style.paddingLeft) - px(style.paddingRight) - 2 * SIDE_ARROW_CLEARANCE
  const column = spreadColumn({ areaWidth, freeHeight, fontSize, measure })
  return column === null ? null : { axis: 'across', column, height: freeHeight }
}

/** The page shown as spreads: its flow, where in it the reader is, and how far apart its spreads are. */
interface ShownSpreads extends SpreadWay {
  flow: HTMLElement
  root: HTMLElement
  pitch: number
  index: number
  count: number
}

/** Which scroll of the flow moves it along its spreads. */
const scrollOf = ({ axis }: SpreadWay) => (axis === 'down' ? 'scrollTop' : 'scrollLeft')

/**
 * Measures the flow again: the spreads' pitch and how many the page holds now. The marker at the end of the flow is
 * moved back to its start while the text's own width is read, and then to the last spread's end, so even a last spread
 * of one column can be scrolled to.
 */
function recount(shown: ShownSpreads) {
  const { flow } = shown
  const scroll = scrollOf(shown)
  const down = shown.axis === 'down'
  /** A block larger than the screen scrolls inside, which can change with the screen. */
  if (down) markScrollers(flow)
  /** Reading the text's length lays the flow out without the marker, which pulls its scroll back from a last spread. */
  const at = flow[scroll]
  flow.style.setProperty('--reader-spread-end', '0px')
  shown.pitch = (down ? flow.clientHeight : flow.clientWidth) + SPREAD_GAP
  shown.count = spreadCount(down ? flow.scrollHeight : flow.scrollWidth, shown.pitch)
  flow.style.setProperty('--reader-spread-end', `${shown.count * shown.pitch - SPREAD_GAP - 1}px`)
  if (flow[scroll] !== at) flow[scroll] = at
}

/** How far a box on screen is from where the flow's first spread starts, a pixel inside it. */
const offsetIn = (shown: ShownSpreads, box: DOMRect): number =>
  startOffset(shown, shown.flow.getBoundingClientRect(), box) + Math.abs(shown.flow[scrollOf(shown)]) + 1

/** The spread holding a passage. */
const spreadOf = (shown: ShownSpreads, range: Range) =>
  spreadAt(offsetIn(shown, range.getClientRects()[0] ?? range.getBoundingClientRect()), shown.pitch)

const sameSpreadLayout = (a: SpreadLayout | null, b: SpreadLayout | null): boolean =>
  a?.axis === b?.axis && a?.column === b?.column && a?.height === b?.height

/**
 * Measures the spread layout whenever the reading area, page bar or window resizes, running `onBeforeChange` before
 * updating `layoutRef` so the caller can anchor the current reading position before entering spreads.
 */
function useMeasuredSpread(
  readingArea: React.RefObject<HTMLDivElement | null>,
  {
    wanted,
    vertical,
    fontSize,
    measure,
    layoutRef,
    onBeforeChange,
  }: {
    wanted: boolean
    vertical: boolean
    fontSize: number
    measure: ReaderPrefs['measure']
    layoutRef: React.RefObject<SpreadLayout | null>
    onBeforeChange: () => void
  },
): SpreadLayout | null {
  const [layout, setLayout] = useState<SpreadLayout | null>(null)
  useLayoutEffect(() => {
    const area = readingArea.current
    const apply = (next: SpreadLayout | null) => {
      if (sameSpreadLayout(layoutRef.current, next)) return
      onBeforeChange()
      layoutRef.current = next
      setLayout(next)
    }
    /** Before the saved settings are read, the page is set as the boot script says, which may be horizontally. */
    const setOff = vertical && document.documentElement.getAttribute('data-reader-vertical') === 'off'
    if (!wanted || setOff || !area) {
      apply(null)
      return
    }
    const remeasure = () => {
      const next = measureSpread(area, { fontSize, measure: MEASURE_VALUES[measure], vertical })
      if (next !== undefined) apply(next)
    }
    remeasure()
    const observer = new ResizeObserver(remeasure)
    observer.observe(area)
    if (area.parentElement) observer.observe(area.parentElement)
    const bar = document.querySelector('[data-testid="reader-page-nav"]')
    if (bar) observer.observe(bar)
    window.addEventListener('resize', remeasure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', remeasure)
    }
  }, [wanted, vertical, fontSize, measure, readingArea, layoutRef, onBeforeChange])
  return layout
}

/**
 * When spreads end on the same page, scrolls the window to the text the reader was at, just below the bars. Not to the
 * page's first text, which would leave the chapter's heading above the window.
 */
function restoreWindowScrollAfterSpreads(root: HTMLElement, anchorOffset: number | null) {
  if (anchorOffset === null || anchorOffset === firstTextReached(root, () => true)) return
  const range = rangeAt(root, anchorOffset)
  if (range) window.scrollBy({ top: range.getBoundingClientRect().top - bandTop() - 24 })
}

/**
 * Snaps an unexpected scroll of the flow to a whole spread: to a link focused into view, the spread holding it;
 * otherwise, as find in page scrolls, the spread nearest the scroll, a half spread's tie going the way it moved (a
 * scroll that only just brings its target in leaves it at the edge it moved towards, half a spread from that spread's
 * start).
 */
function snapSpreadOnScroll(
  spreads: ShownSpreads,
  way: SpreadWay,
  show: (spreads: ShownSpreads, index: number) => void,
  note: (spreads: ShownSpreads) => void,
) {
  const { flow } = spreads
  const scrolled = flow[scrollOf(way)]
  if (Math.abs(scrolled - spreadScroll(spreads.index, spreads.pitch, way)) < 1) return
  recount(spreads)
  const box = flow.getBoundingClientRect()
  const focused = document.activeElement
  const target = focused instanceof HTMLElement && focused !== flow && flow.contains(focused) ? focused : null
  const rect = target?.getBoundingClientRect()
  if (rect && inFlow(way, box, rect)) show(spreads, spreadAt(offsetIn(spreads, rect), spreads.pitch))
  else {
    const at = Math.abs(scrolled) / spreads.pitch
    show(spreads, at > spreads.index ? Math.round(at) : Math.ceil(at - 0.5))
  }
  note(spreads)
}

/** Mounts spread tracking, initial scroll positioning, resize relayout, and scroll-snap listeners on `flow`. */
function mountSpreads({
  flow,
  root,
  way,
  samePage,
  turn,
  anchor,
  shown,
  show,
  note,
  relayout,
}: {
  flow: HTMLElement
  root: HTMLElement
  way: SpreadWay
  samePage: boolean
  turn: Turn
  anchor: React.RefObject<number | null>
  shown: React.RefObject<ShownSpreads | null>
  show: (spreads: ShownSpreads, index: number) => void
  note: (spreads: ShownSpreads) => void
  relayout: (spreads: ShownSpreads) => void
}): () => void {
  if (window.scrollY !== 0) window.scrollTo({ top: 0 })
  const spreads: ShownSpreads = { flow, root, ...way, pitch: 1, index: 0, count: 1 }
  shown.current = spreads
  recount(spreads)
  if (samePage) {
    const range = anchor.current === null ? null : rangeAt(root, anchor.current)
    show(spreads, range ? spreadOf(spreads, range) : 0)
  } else {
    show(spreads, turn === 'back' ? spreads.count - 1 : 0)
    note(spreads)
  }
  /** The flow or its text resized, as when the window does or a picture loads. */
  const observer = new ResizeObserver(() => relayout(spreads))
  observer.observe(flow)
  observer.observe(root)
  const onScroll = () => snapSpreadOnScroll(spreads, way, show, note)
  flow.addEventListener('scroll', onScroll)
  return () => {
    observer.disconnect()
    flow.removeEventListener('scroll', onScroll)
    if (shown.current === spreads) shown.current = null
  }
}

/**
 * A page shown a spread at a time: two columns side by side on a wide screen, in the pages layout, while the reader asks
 * for them, or a vertical book's lines, a screen at a time (spread.ts). Measures the room the reading area has whenever
 * it, the page bar or the window resizes, and returns:
 *
 * - `layout`, the spread the page is laid out in, or null for one column;
 * - `root`, the page root once it is laid out, in one column or as spreads, so nothing scrolls to a place before;
 * - `move`, which shows the next or previous spread and answers `'shown'`, or answers `'turn'` past either end, or
 *   `'off'` while no spreads show;
 * - `revealRange`, which brings a passage into view (see RevealRange);
 * - `more`, whether there are spreads before and after the one shown, for the side arrows on a book's first or last
 *   page;
 * - `carryPlace`, which keeps the first text in view of a page that is about to be drawn again, as when vertical text is
 *   turned on or off, for the page to come back to, also from or to the scrolling layout.
 *
 * A page reached by turning back opens at its last spread, and any other at its first. After each move it notes the
 * first text in the spread, and after any re-layout (the window, the type, the rail or a panel) shows the spread
 * holding that text; when the re-layout ends the spreads, it scrolls the window to that text instead, and when it
 * starts them, it notes the first text wholly below the free band's top first. A scroll of the flow it didn't make (Tab into
 * a link in a hidden column, find in page) is snapped to a whole spread.
 */
function useSpread(
  readingArea: React.RefObject<HTMLDivElement | null>,
  prefs: ReaderPrefs,
  ownFont: OwnFontView,
  {
    path,
    vertical,
    progression,
    pageRoot,
    turn,
    reduce,
  }: {
    /** The address of the page, whose root is `pageRoot`. */
    path: string
    vertical: boolean
    progression: SpreadWay['progression']
    pageRoot: HTMLElement | null
    turn: Turn
    reduce: boolean
  },
) {
  const wanted = vertical || (prefs.spread && prefs.layout === 'pages')
  /** The page root last laid out, in one column or as spreads, once its layout is settled. */
  const [laidRoot, setLaidRoot] = useState<HTMLElement | null>(null)
  const [more, setMore] = useState<{ prev: boolean; next: boolean }>(NO_MORE)
  const layoutRef = useRef<SpreadLayout | null>(null)
  const rootRef = useRef(pageRoot)
  rootRef.current = pageRoot
  /**
   * The turn that brought the reader to the page, read when its article is laid out. The Reader sets it as the address
   * changes, and the page turn's exit animation runs before the new page's article mounts, so it is the new page's.
   */
  const turnRef = useRef(turn)
  turnRef.current = turn
  /** The page-text offset of the text the reader was at, kept across re-layouts. */
  const anchor = useRef<number | null>(null)
  const shown = useRef<ShownSpreads | null>(null)
  /** The page's article laid out last, and whether it showed as spreads. */
  const laidOut = useRef<{ article: Element | null; spreads: boolean } | null>(null)

  const { fontSize, measure } = prefs
  /** What changes how the text is set without always changing the size of its box, which is all an observer sees. */
  const type = [
    prefs.font,
    /** A font of the reader's own can arrive after the page is laid out, and be replaced. */
    prefs.ownFont && ownFont.revision,
    prefs.weight,
    prefs.letterSpacing,
    prefs.wordSpacing,
    prefs.leading,
    prefs.justify,
  ].join()
  /**
   * Notes the first text wholly below the free band's top, while no spread says where the reader is. A line the bars cover
   * in part doesn't count: it can end the spread before, where the page would then go back a spread each time.
   */
  const noteInView = useCallback((root: HTMLElement | null) => {
    if (layoutRef.current || !root?.isConnected) return
    const top = bandTop()
    anchor.current = firstTextReached(root, (box) => box.top >= top - 1)
  }, [])
  /** A place to come back to on the page of this address, whatever article it is then drawn in. */
  const carried = useRef<{ path: string; offset: number } | null>(null)
  const carryPlace = useCallback(
    (from: PageRoot) => {
      noteInView(from.el)
      carried.current = anchor.current === null ? null : { path: from.path, offset: anchor.current }
    },
    [noteInView],
  )
  const onBeforeLayoutChange = useCallback(() => noteInView(rootRef.current), [noteInView])
  const layout = useMeasuredSpread(readingArea, {
    wanted,
    vertical,
    fontSize,
    measure,
    layoutRef,
    onBeforeChange: onBeforeLayoutChange,
  })

  const show = useCallback((spreads: ShownSpreads, index: number) => {
    spreads.index = Math.min(Math.max(0, index), spreads.count - 1)
    const scroll = scrollOf(spreads)
    const to = spreadScroll(spreads.index, spreads.pitch, spreads)
    if (Math.abs(spreads.flow[scroll] - to) >= 1) spreads.flow[scroll] = to
    const next = { prev: spreads.index > 0, next: spreads.index < spreads.count - 1 }
    setMore((current) => (current.prev === next.prev && current.next === next.next ? current : next))
  }, [])

  const note = useCallback((spreads: ShownSpreads) => {
    const flow = spreads.flow.getBoundingClientRect()
    anchor.current = firstTextReached(spreads.root, (box) => startOffset(spreads, flow, box) >= -1)
  }, [])

  /** The text has moved in its columns: counts them again, and goes back to the spread with the noted text. */
  const relayout = useCallback(
    (spreads: ShownSpreads) => {
      recount(spreads)
      const range = anchor.current === null ? null : rangeAt(spreads.root, anchor.current)
      show(spreads, range ? spreadOf(spreads, range) : spreads.index)
    },
    [show],
  )

  useLayoutEffect(() => {
    const root = pageRoot
    if (!root?.isConnected) return
    const before = laidOut.current
    const flow = layout ? root.closest<HTMLElement>('.reader-spread, .reader-vertical') : null
    const article = root.closest('#reader-content')
    laidOut.current = { article, spreads: flow !== null }
    setLaidRoot(root)
    const place = carried.current?.path === path ? carried.current : null
    if (place) {
      anchor.current = place.offset
      carried.current = null
    }
    const samePage = place !== null || (before !== null && article === before.article)
    if (!flow) {
      shown.current = null
      setMore(NO_MORE)
      if (samePage && before?.spreads) restoreWindowScrollAfterSpreads(root, anchor.current)
      if (!samePage) anchor.current = null
      return
    }
    return mountSpreads({
      flow,
      root,
      way: { axis: layout?.axis ?? 'across', progression },
      samePage,
      turn: turnRef.current,
      anchor,
      shown,
      show,
      note,
      relayout,
    })
  }, [path, pageRoot, layout, progression, show, note, relayout])

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs whenever the type's settings change.
  useLayoutEffect(() => {
    if (shown.current) relayout(shown.current)
  }, [type, relayout])

  const move = useCallback(
    (direction: Direction): 'shown' | 'turn' | 'off' => {
      const spreads = shown.current
      if (!spreads) return 'off'
      recount(spreads)
      const next = spreadStep(direction, spreads)
      if (next.kind === 'turn') return 'turn'
      show(spreads, next.index)
      note(spreads)
      return 'shown'
    },
    [show, note],
  )

  const revealRange: RevealRange = useCallback(
    (range, at) => {
      const spreads = shown.current
      if (spreads?.flow.contains(range.startContainer)) {
        recount(spreads)
        show(spreads, spreadOf(spreads, range))
        note(spreads)
        return
      }
      if (!at) return
      const rect = range.getBoundingClientRect()
      const top =
        at === 'third' ? rect.top - window.innerHeight / 3 : rect.top + rect.height / 2 - window.innerHeight / 2
      window.scrollBy({ top, behavior: reduce ? 'auto' : 'smooth' })
    },
    [show, note, reduce],
  )

  /** The page-text offset of the first text in the spread shown, or null while no spreads show. */
  const firstShown = useCallback(() => (shown.current ? anchor.current : null), [])

  return { layout, root: laidRoot, move, revealRange, more, firstShown, carryPlace }
}

const NO_MORE = { prev: false, next: false }

const FULLSCREEN_KEY = 'reader-fullscreen'

function clearFullscreenFlag() {
  document.documentElement.removeAttribute('data-reader-fullscreen')
  sessionStorage.removeItem(FULLSCREEN_KEY)
}

function useFullscreen() {
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    if (sessionStorage.getItem(FULLSCREEN_KEY) === 'on') {
      root.setAttribute('data-reader-fullscreen', 'on')
      setFullscreen(true)
    }
    root.removeAttribute('data-reader-fullscreen-pending')
    const onChange = () => {
      if (!document.fullscreenElement && root.getAttribute('data-reader-fullscreen') === 'on') {
        clearFullscreenFlag()
        setFullscreen(false)
      }
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      clearFullscreenFlag()
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [])

  const toggleFullscreen = async () => {
    const root = document.documentElement
    if (fullscreen) {
      clearFullscreenFlag()
      setFullscreen(false)
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {})
      return
    }
    root.setAttribute('data-reader-fullscreen', 'on')
    sessionStorage.setItem(FULLSCREEN_KEY, 'on')
    setFullscreen(true)
    await root.requestFullscreen?.().catch(() => {})
  }

  return [fullscreen, toggleFullscreen] as const
}

function useNavigationIntent() {
  const state = useRef<navigation.Intent>(navigation.IDLE)
  const [intent] = useState(() => ({
    send: (event: navigation.IntentEvent) => {
      state.current = navigation.next(state.current, event)
    },
    arrival: (href: string, voicePlaces: boolean) => navigation.arrival(state.current, href, voicePlaces),
    canTurn: () => navigation.canTurn(state.current),
    showsLoadingBar: () => navigation.showsLoadingBar(state.current),
  }))
  return intent
}
type NavigationIntent = ReturnType<typeof useNavigationIntent>

function LoadingBar({ shows }: { shows: () => boolean }) {
  const { t } = useLingui()
  const loading = useRouterState({ select: (s) => s.status === 'pending' })
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!loading || !shows()) {
      setShow(false)
      return
    }
    const timer = setTimeout(() => setShow(true), 260)
    return () => clearTimeout(timer)
  }, [loading, shows])
  if (!show) return null
  return (
    <div
      className="fixed inset-x-0 top-0 z-[100] h-[2px] overflow-hidden bg-r-accent/15 eink:bg-transparent"
      role="progressbar"
      data-testid="reader-loading"
      aria-label={t`Loading page`}
    >
      <div className="h-full w-2/5 animate-[indeterminate_1s_ease-in-out_infinite] bg-r-accent" />
    </div>
  )
}
