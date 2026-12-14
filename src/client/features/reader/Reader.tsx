import { Drawer } from '@base-ui/react/drawer'
import { useLingui } from '@lingui/react/macro'
import { useRouteContext, useRouter, useRouterState } from '@tanstack/react-router'
import { ArrowLeft, CloudOff, List, Maximize, Minimize, PenLine, Share2 } from 'lucide-react'
import { useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppLink, isPlainClick } from '~/client/components/AppLink'
import { useToast } from '~/client/components/Toast'
import { AskPanel } from '~/client/features/ask/AskPanel'
import { QUOTE_MAX } from '~/client/features/ask/ask-client'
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
import { newNoteSearch } from '~/client/features/notes/link-search'
import { NotesPanel, type PanelView, panelViewOf } from '~/client/features/notes/NotesPanel'
import { useHandwrittenNotes } from '~/client/features/notes/use-note-links'
import { useOfflineMarks } from '~/client/features/offline/use-offline-marks'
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
import type { OverlayClip } from '~/shared/audiobooks/overlay'
import { isPrivateBookSlug } from '~/shared/content/book-slug'
import type { NavTarget } from '~/shared/content/navigation'
import { toStored } from '~/shared/content/position'
import type { AudiobookPlayer } from '~/shared/content/private-book'
import { labelOf, positionOf, type ReaderView } from '~/shared/content/reader-view'
import { AskButton, IconButton, ListenButton, ReadAloudButton } from './ChromeButtons'
import { ContentsDrawer, TocPanel, type TocTab } from './Contents'
import { useChapterLinks } from './chapter-links'
import { rememberReading } from './continue-reading'
import { episodeForChapter } from './listen'
import * as navigation from './navigation-intent'
import { useNoteLinks } from './note-links'
import { clipAt, clipFrom } from './overlay-follow'
import { type Direction, type OnRoot, type OnTap, Page, type PageRoot, type Turn, turnFor } from './Page'
import { BottomBar, SideArrows } from './PageNav'
import { PictureViewer, usePictureLinks } from './PictureViewer'
import { keyStep, type ReaderOverlays, TYPING_OR_DIALOG } from './page-keys'
import { screenStep, tapZone } from './page-turns'
import { type ColumnHandle, ScrollColumn } from './ScrollColumn'
import { SettingsPopover } from './SettingsPopover'
import { AskSheet, FootnoteSheet, NotesSheet, type OpenNote } from './Sheets'
import type { ColumnPage } from './scroll-column'
import { useReaderPrefs } from './use-reader-prefs'
import { useReadingSpeed } from './use-reading-speed'

function useEmbedded(): boolean {
  const [embedded, setEmbedded] = useState(false)
  useEffect(() => setEmbedded(isEmbedded()), [])
  return embedded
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
  const { t, i18n } = useLingui()
  const router = useRouter()
  const toast = useToast()
  const desktop = useMediaQuery('(min-width: 900px)')
  const [prefs, update] = useReaderPrefs()
  const scrollMode = prefs.layout === 'scroll'
  const [columnPages, setColumnPages] = useState<readonly ColumnPage[]>([])
  const column = useRef<ColumnHandle | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<'toolbar' | 'floating' | null>(null)
  const [tocOpen, setTocOpen] = useState(false)
  /** The note open in the sheet: a printed page's footnote by its page and id, or an imported book's note. */
  const [footnoteAt, setFootnoteAt] = useState<
    { kind: 'paged'; path: string; id: string } | { kind: 'html'; html: string } | null
  >(null)
  const [turn, setTurn] = useState<Turn>('fade')
  const intent = useNavigationIntent()
  const [askSheetOpen, setAskSheetOpen] = useState(false)
  const askButton = useRef<HTMLButtonElement>(null)
  const askBox = useRef<HTMLTextAreaElement>(null)
  const askFocus = useRef<'box' | 'button' | null>(null)
  const [askQuote, setAskQuote] = useState<string | null>(null)
  const readingArea = useRef<HTMLDivElement>(null)
  const panelOpen = desktop && prefs.askOpen
  const sheetOpen = askSheetOpen && !desktop
  const ask = useAsk(view.book.slug, positionOf(view), { signedIn, active: panelOpen || sheetOpen })
  const askVoice = useAskVoice({
    ask,
    lang: view.book.language,
    privateBook: isPrivateBookSlug(view.book.slug),
    active: panelOpen || sheetOpen,
    send: (text) => {
      void ask.ask(text, askQuote, { spoken: true })
      setAskQuote(null)
    },
  })
  /** No smooth scrolls or pulses when the device asks for reduced motion, or on an e-ink screen, where they smear. */
  const reduce = useReducedMotion() || prefs.eink
  /** Learns the reader's pace on this device from the pages they turn, not while read aloud or an audiobook plays. */
  const wordsPerMinute = useReadingSpeed(view, usePlayer().playing)

  const embedded = useEmbedded()
  /** Highlights and bookmarks offline, from the copy's snapshot, with changes queued to send later. */
  const keptAs = offline && offlineAccount !== null ? { account: offlineAccount } : null
  const marksOffline = keptAs !== null
  const highlights = useHighlights(view.book.slug, { signedIn, embedded, offline: keptAs })
  const bookmarks = useBookmarks(view.book.slug, { signedIn, embedded, offline: keptAs })
  const lookup = useLookup({ book: view.book.slug, lang: view.book.language, signedIn })
  /**
   * Handwritten notes need the server: signed in, online, and not in an offline copy or an embed. The panel's open
   * state is the reader's own, not a saved setting, so it never comes back by itself after a reload.
   */
  const online = useOnline()
  const notesEnabled = signedIn && online && !offline && !embedded
  const notes = useHandwrittenNotes(view.book.slug, view.canonicalPath, notesEnabled)
  const [notesOpen, setNotesOpen] = useState(false)
  /** The list, or the note open beside the page, which stays open as the pages turn. */
  const [notesView, setNotesView] = useState<PanelView>({ kind: 'list' })
  const [notesSheetOpen, setNotesSheetOpen] = useState(false)
  /**
   * The panel stays open, with any note in it, when the connection drops: its editor keeps the strokes and retries,
   * as the note's own page does. Only the button, and loading the list, need the connection.
   */
  const notesPanelOpen = desktop && notesOpen && signedIn && !offline && !embedded
  const notesHere = notes.split.here.length > 0
  const audioBookmarks = useAudioBookmarks(view.book.slug)
  const listening = embedded ? null : audioBookmarks
  const [tocTab, setTocTab] = useState<TocTab>('contents')
  const [editing, setEditing] = useState<Editing | null>(null)
  const [popover, setPopover] = useState<{ key: string; rect: DOMRect } | null>(null)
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
  const [flash, setFlash] = useState<string | null>(null)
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
  const ranges = useRef<{ key: string; range: Range }[]>([])
  const popoverKey = popover?.key ?? null
  useEffect(() => {
    const pages = [...roots].flatMap(([path, el]) =>
      viewFor(path) ? [{ page: readPage(el), items: itemsOn(path) }] : [],
    )
    ranges.current = paintPages(pages, popoverKey, flash)
  }, [roots, viewFor, itemsOn, popoverKey, flash])
  useEffect(() => clearPaint, [])

  const { canReadAloud, readingHere, readAloudHere, readAloudFrom, stopFollowing, voicePlacesPage } = useVoiceOnPage(
    view,
    roots,
    viewFor,
    embedded,
    scrollMode ? column : null,
    intent,
    reduce,
  )
  const overlayClips = useOverlayClips(view, audio, !embedded && !offline)
  const narrated = useNarratedClip(audio, overlayClips)
  const { canListen, listeningHere, listenHere, followed, follow } = useListenHere(
    view,
    audio,
    embedded,
    intent,
    narrated !== null,
  )
  const { listensAt, listenFrom } = useOverlayFollow({
    view,
    audio,
    clips: overlayClips,
    narrated,
    roots,
    viewFor,
    column: scrollMode ? column : null,
    intent,
    followed,
    follow,
    reduce,
  })

  const toggleAsk = () => {
    if (!desktop) {
      setAskSheetOpen(true)
      return
    }
    askFocus.current = prefs.askOpen ? 'button' : 'box'
    if (!prefs.askOpen) closeNotes()
    update({ askOpen: !prefs.askOpen })
  }
  /** Opens or closes the notes: beside the page on a wide screen, where they take Ask's place, or in a sheet. */
  const toggleNotes = () => {
    if (!desktop) {
      setNotesSheetOpen(true)
      return
    }
    if (!notesOpen && prefs.askOpen) update({ askOpen: false })
    setNotesOpen(!notesOpen)
    setNotesView({ kind: 'list' })
  }
  const closeNotes = () => {
    setNotesOpen(false)
    setNotesView({ kind: 'list' })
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
    if (prefs.askOpen) update({ askOpen: false })
    setNotesOpen(true)
    setNotesView(
      panelViewOf(
        noteId ? { kind: 'note', id: noteId } : { kind: 'new', link: { book: view.book.slug, highlight: highlightId } },
      ),
    )
  }
  const notesButton = (where: 'toolbar' | 'floating') =>
    notesEnabled && (
      <IconButton
        label={notesHere ? t`Handwritten notes, some on this page` : t`Handwritten notes`}
        data-testid="reader-notes"
        onClick={toggleNotes}
        expanded={where === 'toolbar' ? notesSheetOpen : notesOpen}
        bordered={where === 'floating'}
        dot={notesHere}
      >
        <PenLine className="size-[18px]" />
      </IconButton>
    )
  const notesPanelProps = {
    notes,
    newNote: newNoteSearch(view.book.slug, positionOf(view)),
    bookTitle: view.book.title,
    highlightColor: (id: string) => highlights.items.find((item) => item.id === id)?.color,
  }
  const openAsk = () => {
    if (!desktop) {
      setAskSheetOpen(true)
      return
    }
    if (prefs.askOpen) askBox.current?.focus()
    else {
      askFocus.current = 'box'
      closeNotes()
      update({ askOpen: true })
    }
  }
  const askAbout = (quote: string) => {
    setAskQuote(quote)
    openAsk()
  }
  const askAction = (action: 'explain' | 'define', quote: string, question: string) => {
    if (!signedIn) return askAbout(quote)
    openAsk()
    void ask.ask(question, quote, { action })
  }
  const explain = (quote: string) => askAction('explain', quote, EXPLAIN_QUESTION)
  /**
   * The recap offer's Recap: Ask's own recap, sent with the pages up to here as the offer says, even when the whole
   * book is on for this book's Ask. While Ask is still answering, `ask` ignores it.
   */
  const recap = () => {
    openAsk()
    void ask.ask(RECAP_QUESTION, null, { action: 'recap', upToPage: true })
  }
  const popoverItem = (popover && highlights.items.find((h) => h.key === popover.key)) || null
  /** Closes the popover and hands its passage, as a quote no longer than Ask takes, to `send`. */
  const sendPopoverQuote = (send: (quote: string) => void) => () => {
    const quote = popoverItem ? [...popoverItem.text.replace(/\s+/g, ' ')].slice(0, QUOTE_MAX).join('') : null
    setPopover(null)
    if (quote) send(quote)
  }
  const showTocTab = (tab: TocTab) => {
    setTocTab(tab)
    if (!desktop) setTocOpen(true)
    else if (prefs.sidebarHidden) update({ sidebarHidden: false })
  }
  const openHighlights = (next: Editing | null) => {
    showTocTab('highlights')
    setEditing(next)
  }
  /** Closes the popover and opens its highlight in the Highlights tab, at its note, or at its tags or a new card. */
  const editPopoverItem = (at: Pick<Editing, 'tags' | 'card'> = {}) => {
    setPopover(null)
    if (popoverItem) openHighlights({ key: popoverItem.key, focus: true, ...at })
  }
  const openBookmarks = () => showTocTab('bookmarks')
  const ribbonFor = (page: ReaderView) =>
    (offline && !marksOffline) || bookmarks.state === 'off' ? null : (
      <BookmarkRibbon
        pressed={bookmarks.onPage(page.canonicalPath).length > 0}
        state={bookmarks.state}
        onToggle={() => (bookmarks.state === 'signed_out' ? openBookmarks() : bookmarks.toggle(page))}
      />
    )
  const openContents = () => {
    setTocTab('contents')
    setTocOpen(true)
  }
  const openPopover = useCallback((key: string) => {
    const rect = paintedRect(ranges.current, key)
    if (rect) setPopover({ key, rect })
  }, [])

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
    const onClick = (e: MouseEvent) => {
      if (document.getSelection()?.isCollapsed === false) return
      if ((e.target as HTMLElement).closest?.('a, button, input, textarea, [data-run-layer]')) return
      const key = hitTest(ranges.current, e.clientX, e.clientY)
      if (key) openPopover(key)
    }
    area.addEventListener('click', onClick)
    return () => area.removeEventListener('click', onClick)
  }, [openPopover])

  useHighlightArrival(view.canonicalPath, pageItems, pageRoot, reduce, setFlash)

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the panel opens or closes
  useEffect(() => {
    const target = askFocus.current
    askFocus.current = null
    if (target === 'box') askBox.current?.focus()
    else if (target === 'button') askButton.current?.focus()
  }, [panelOpen])

  const navRef = useRef(view.nav)
  navRef.current = view.nav

  const goTo = useCallback(
    (target: NavTarget, direction: Turn) => {
      if (target.kind === 'start' || target.kind === 'end' || !intent.canTurn()) return
      stopFollowing()
      if (scrollMode && target.kind === 'page' && column.current) {
        column.current.reveal(target.href, { scroll: true })
        return
      }
      intent.send({ type: 'turned', turn: direction })
      router.navigate({ href: target.href }).catch(() => intent.send({ type: 'turnFailed' }))
    },
    [router, stopFollowing, scrollMode, intent],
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
      const root = document.documentElement
      /** Fullscreen hides the page bar, which then has no box: the window is free to its bottom. */
      const bar = document.querySelector('[data-testid="reader-page-nav"]')?.getBoundingClientRect()
      const barTop = bar && bar.height > 0 ? bar.top : Number.POSITIVE_INFINITY
      const move = screenStep(direction, {
        pageTop: page.top,
        pageBottom: page.bottom,
        viewTop: Number.parseFloat(getComputedStyle(root).getPropertyValue('--site-nav-h')) || 0,
        viewBottom: Math.min(window.innerHeight, barTop),
      })
      if (move.kind === 'turn') turnPage(direction)
      else window.scrollBy({ top: move.by, behavior: reduce ? 'auto' : 'smooth' })
    },
    [turnPage, reduce],
  )

  const overlays: ReaderOverlays = useMemo(
    () => ({
      settings: Boolean(settingsOpen),
      contents: tocOpen,
      footnote: Boolean(footnoteAt),
      askSheet: askSheetOpen,
      popover: Boolean(popover),
      lookup: Boolean(lookup.target),
      picture: Boolean(picture),
      runCode: Boolean(runTarget),
    }),
    [settingsOpen, tocOpen, footnoteAt, askSheetOpen, popover, lookup.target, picture, runTarget],
  )

  /**
   * A tap on the page's left or right edge steps back or forward a screen, as PageUp and PageDown do, the other way
   * round in a right-to-left book (see tapZone). A tap is left to the browser while an overlay is open or text is
   * selected, and on a link, a control or a painted highlight, whose click then does what it always does.
   */
  const tapPage: OnTap = ({ x, y, target }) => {
    if (Object.values(overlays).some(Boolean) || document.getSelection()?.isCollapsed === false) return false
    if ((target as Element | null)?.closest?.(TAP_KEEPS) || hitTest(ranges.current, x, y)) return false
    const direction = tapZone(x, window.innerWidth, view.book.direction)
    if (!direction) return false
    stepScreen(direction)
    return true
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per page.
  useEffect(() => {
    const arrived = intent.arrival(view.canonicalPath, false)
    intent.send({ type: 'arrived', href: view.canonicalPath })
    if (view.nav.next.kind === 'end') void noteFinished(view.book.slug, view.book.title, { signedIn, toast })
    if (arrived.turn !== null) setTurn(arrived.turn)
    if (arrived.closeOverlays) {
      setFootnoteAt(null)
      setTocOpen(false)
      setPopover(null)
      lookup.dispatch({ type: 'close' })
      closePicture()
    }
    rememberReading(view)
  }, [view.canonicalPath])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const step = keyStep(event, overlays, { layout: prefs.layout, progression: view.book.direction })
      if (!step) return
      event.preventDefault()
      if (step.by === 'page') turnPage(step.direction)
      else stepScreen(step.direction)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [turnPage, stepScreen, overlays, prefs.layout, view.book.direction])

  const [fullscreen, toggleFullscreen] = useFullscreen()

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
  const updatePrefs = (patch: Partial<typeof prefs>) => {
    if (patch.layout === 'pages' && scrollMode) {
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

  const share = async () => {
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

  const footnotePage = footnoteAt?.kind === 'paged' ? viewFor(footnoteAt.path)?.page : undefined
  const pagedFootnote =
    footnotePage?.kind === 'paged' && footnoteAt?.kind === 'paged'
      ? footnotePage.footnotes.find((f) => f.id === footnoteAt.id)
      : undefined
  const openNote: OpenNote | undefined =
    footnoteAt?.kind === 'html' ? footnoteAt : pagedFootnote && { kind: 'paged', footnote: pagedFootnote }
  const settingsButton = (
    <button
      type="button"
      data-testid="reader-settings"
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
  )
  const settingsPopover = (where: 'toolbar' | 'floating') => (
    <SettingsPopover
      tone={view.book.tone}
      prefs={prefs}
      update={updatePrefs}
      showPanel={where === 'floating'}
      syncs={signedIn && !embedded}
      offersRecap={signedIn && !embedded}
      open={settingsOpen === where}
      onOpenChange={(open) => setSettingsOpen(open ? where : null)}
      onClosed={settingsClosed}
      trigger={settingsButton}
    />
  )
  const tocTabs = (onNavigate?: () => void) => ({
    tab: tocTab,
    onTab: setTocTab,
    highlights:
      highlights.state === 'off' ? null : (
        <HighlightsTab
          api={highlights}
          view={view}
          editing={editing}
          setEditing={setEditing}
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
          canPlay={canReadAloud}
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
  const askPanelProps = {
    view,
    signedIn,
    ask,
    voice: askVoice,
    currentHref: view.canonicalPath,
    quote: askQuote,
    onClearQuote: () => setAskQuote(null),
    highlightPages,
  }

  return (
    <div
      data-reader
      data-tone={view.book.tone}
      className="min-h-[calc(100dvh-var(--site-nav-h))] bg-r-page text-r-ink transition-colors duration-300"
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest?.('a[href^="/"]')) stopFollowing()
        scrollToLinked(e)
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

      <div
        data-chrome
        className="sticky top-[var(--site-nav-h)] z-30 flex h-12 items-center gap-1 border-b border-r-line bg-r-page/92 eink:bg-r-page px-2 backdrop-blur-md min-[900px]:hidden eink:h-[57px] eink:overflow-x-auto eink:[scrollbar-width:none]"
      >
        <IconButton label={t`Contents`} data-testid="reader-contents" onClick={openContents} expanded={tocOpen}>
          <List className="size-5" />
        </IconButton>
        <AppLink
          href={view.book.href}
          data-testid="reader-book-link"
          className="flex min-w-0 flex-1 items-center gap-1 px-1 text-[14px] text-r-muted"
        >
          <ArrowLeft className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{view.book.title}</span>
        </AppLink>
        <IconButton label={t`Share`} data-testid="reader-share" onClick={share}>
          <Share2 className="size-[18px]" />
        </IconButton>
        {canListen && <ListenButton listening={listeningHere} onClick={listenHere} compact />}
        {canReadAloud && <ReadAloudButton reading={readingHere} onClick={readAloudHere} compact />}
        {offline ? <OfflineChip /> : <AskButton onClick={toggleAsk} expanded={askSheetOpen} compact />}
        {notesButton('toolbar')}
        {settingsPopover('toolbar')}
        <IconButton label={t`Read fullscreen`} data-testid="reader-fullscreen" onClick={toggleFullscreen}>
          <Maximize className="size-[18px]" />
        </IconButton>
      </div>

      <div className="flex">
        <aside
          aria-label={t`Book contents panel`}
          data-chrome
          className="sticky top-[var(--site-nav-h)] flex h-[calc(100dvh-var(--site-nav-h)-var(--player-h))] w-[288px] shrink-0 flex-col border-r border-r-line bg-r-page max-[899px]:hidden rail-hidden:hidden"
        >
          <TocPanel view={view} onCollapse={() => update({ sidebarHidden: true })} {...tocTabs()} />
        </aside>

        <div className="relative min-w-0 flex-1 pb-[calc(60px+var(--player-h)+40px)]">
          <button
            type="button"
            data-chrome
            data-testid="reader-show-contents"
            onClick={() => {
              setTocTab('contents')
              update({ sidebarHidden: false })
            }}
            className="fixed top-[calc(var(--site-nav-h)+16px)] left-4 z-20 hidden h-11 items-center gap-2 rounded-full border border-r-line bg-r-paper/90 eink:bg-r-paper px-3.5 text-[13.5px] shadow-sm backdrop-blur transition hover:border-r-accent/50 eink:h-12 min-[900px]:rail-hidden:inline-flex"
          >
            <List className="size-4" aria-hidden />
            {t`Contents`}
          </button>
          <div
            data-chrome
            className="sticky top-[calc(var(--site-nav-h)+16px)] z-20 float-right mr-4 flex items-center gap-2 max-[899px]:hidden"
          >
            {canListen && <ListenButton listening={listeningHere} onClick={listenHere} />}
            {canReadAloud && <ReadAloudButton reading={readingHere} onClick={readAloudHere} />}
            {offline ? <OfflineChip /> : <AskButton ref={askButton} onClick={toggleAsk} expanded={prefs.askOpen} />}
            {notesButton('floating')}
            {settingsPopover('floating')}
            <IconButton
              label={t`Read fullscreen`}
              title={t`Read fullscreen — hide menus`}
              data-testid="reader-fullscreen"
              onClick={toggleFullscreen}
              bordered
            >
              <Maximize className="size-[18px]" />
            </IconButton>
          </div>

          {fullscreen && (
            <button
              type="button"
              data-testid="reader-exit-fullscreen"
              onClick={toggleFullscreen}
              className="fixed top-4 right-4 z-40 inline-flex h-11 items-center gap-2 rounded-full border border-r-line bg-r-paper/90 eink:bg-r-paper px-3.5 text-[13.5px] shadow-sm backdrop-blur transition hover:border-r-accent/50 eink:h-12"
            >
              <Minimize className="size-4" aria-hidden />
              {t`Exit fullscreen`}
            </button>
          )}

          <ReadElsewhere view={view} signedIn={signedIn} embedded={embedded} />
          <RecapOffer
            view={view}
            signedIn={signedIn}
            online={online}
            offline={offline}
            embedded={embedded}
            onRecap={recap}
          />
          <RunCodeContext.Provider value={runCode}>
            {scrollMode ? (
              <ScrollColumn
                view={view}
                areaRef={readingArea}
                onRoot={onRoot}
                onFootnote={(path, id) => setFootnoteAt({ kind: 'paged', path, id })}
                corner={ribbonFor}
                onPages={setColumnPages}
                intent={columnIntent}
                handle={column}
              />
            ) : (
              <Page
                view={view}
                turn={turn}
                onFootnote={(id) => setFootnoteAt({ kind: 'paged', path: view.canonicalPath, id })}
                onSwipe={turnPage}
                onTap={tapPage}
                areaRef={readingArea}
                onRoot={onRoot}
                corner={ribbonFor(view)}
              />
            )}
          </RunCodeContext.Provider>
          {(!offline || marksOffline) && (
            <SelectionToolbar
              area={readingArea}
              rootOf={rootOf}
              highlighting={!embedded}
              onAsk={offline ? undefined : askAbout}
              onExplain={offline ? undefined : explain}
              explainDisabled={ask.busy}
              onHighlight={highlightSelection}
              onReadAloud={canReadAloud ? readAloudFrom : undefined}
              listensAt={embedded ? undefined : listensAt}
              onListen={listenFrom}
              lang={view.book.language}
              onLookUp={
                embedded || offline
                  ? undefined
                  : (selected) => {
                      document.getSelection()?.removeAllRanges()
                      lookup.open(selected, positionOf((selected.path ? viewFor(selected.path) : null) ?? view))
                    }
              }
            />
          )}

          <SideArrows view={view} turnPage={turnPage} />
          <PictureViewer picture={picture} onClose={closePicture} />
          <RunDialog
            target={runTarget}
            access={runAccess(viewer)}
            edits={runEdits}
            session={runSession}
            onClose={() => setRunTarget(null)}
          />
        </div>

        {!offline && (
          <aside
            aria-label={t`Ask this book`}
            data-chrome
            className="sticky top-[var(--site-nav-h)] hidden h-[calc(100dvh-var(--site-nav-h)-var(--player-h))] w-[380px] shrink-0 flex-col border-l border-r-line bg-r-page min-[900px]:ask-open:flex embed:hidden!"
          >
            <AskPanel
              {...askPanelProps}
              heading={<h2 className="font-display text-[16px] font-semibold">{t`Ask this book`}</h2>}
              onClose={toggleAsk}
              textareaRef={askBox}
            />
          </aside>
        )}
        {notesPanelOpen && (
          <aside
            aria-label={t`Handwritten notes`}
            data-chrome
            data-testid="reader-notes-panel"
            className={cn(
              'sticky top-[var(--site-nav-h)] flex h-[calc(100dvh-var(--site-nav-h)-var(--player-h))] shrink-0 flex-col border-l border-r-line bg-r-page',
              notesView.kind === 'list' ? 'w-[380px]' : 'w-[440px]',
            )}
          >
            <NotesPanel
              {...notesPanelProps}
              heading={<h2 className="font-display text-[16px] font-semibold">{t`Handwritten notes`}</h2>}
              onClose={closeNotes}
              view={notesView}
              onView={setNotesView}
            />
          </aside>
        )}
      </div>

      <BottomBar
        view={view}
        goTo={goTo}
        onShare={share}
        progressMode={prefs.progress}
        wordsPerMinute={wordsPerMinute}
        onProgressMode={(progress) => update({ progress })}
      />

      <ContentsDrawer
        view={view}
        open={tocOpen && !desktop}
        onOpenChange={setTocOpen}
        {...tocTabs(() => setTocOpen(false))}
      />
      <HighlightPopover
        item={popoverItem}
        rect={popover?.rect ?? null}
        tone={view.book.tone}
        onClose={() => setPopover(null)}
        onColor={(color) => popoverItem && highlights.recolor(popoverItem.key, color)}
        onNote={() => editPopoverItem()}
        onTags={() => editPopoverItem({ tags: true })}
        drawnNote={
          notesEnabled && popoverItem
            ? {
                exists: notes.links.some((link) => link.highlightId === popoverItem.id),
                onOpen: () => {
                  setPopover(null)
                  openDrawnNote(popoverItem.id)
                },
              }
            : undefined
        }
        onMakeCard={offline ? undefined : () => editPopoverItem({ card: true })}
        onAsk={offline ? undefined : sendPopoverQuote(askAbout)}
        onExplain={offline ? undefined : sendPopoverQuote(explain)}
        explainDisabled={ask.busy}
        onCopy={async () => {
          const text = popoverItem?.text ?? ''
          setPopover(null)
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
                setPopover(null)
                if (popoverItem)
                  void shareHighlightImage(
                    { id: popoverItem.id, title: view.book.title },
                    browserShareDeps(toast, (message) => i18n._(message)),
                  )
              }
        }
        onDelete={() => {
          setPopover(null)
          if (popoverItem) void highlights.remove(popoverItem.key)
        }}
      />
      <LookupCard
        lookup={lookup}
        signedIn={signedIn}
        bookLang={view.book.language}
        tone={view.book.tone}
        desktop={desktop}
        currentHref={view.canonicalPath}
        explainDisabled={ask.busy}
        onExplain={(term, quote) => {
          lookup.dispatch({ type: 'close' })
          askAction('define', quote, t`What does “${term}” mean here?`)
        }}
      />
      <FootnoteSheet tone={view.book.tone} note={openNote} onClose={() => setFootnoteAt(null)} />
      <AskSheet open={sheetOpen && !offline} onOpenChange={setAskSheetOpen} tone={view.book.tone}>
        <AskPanel
          {...askPanelProps}
          heading={<Drawer.Title className="font-display text-[16px] font-semibold">{t`Ask this book`}</Drawer.Title>}
          onClose={() => setAskSheetOpen(false)}
          onNavigate={() => setAskSheetOpen(false)}
        />
      </AskSheet>
      <NotesSheet
        open={notesSheetOpen && !desktop && notesEnabled}
        onOpenChange={setNotesSheetOpen}
        tone={view.book.tone}
      >
        <NotesPanel
          {...notesPanelProps}
          heading={
            <Drawer.Title className="font-display text-[16px] font-semibold">{t`Handwritten notes`}</Drawer.Title>
          }
          onClose={() => setNotesSheetOpen(false)}
          onNavigate={() => setNotesSheetOpen(false)}
        />
      </NotesSheet>
    </div>
  )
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

/** Scrolls to the highlight a `#highlight-<id>` hash names on this page and flashes it, once per page and highlight. */
function useHighlightArrival(
  path: string,
  pageItems: readonly HighlightItem[],
  pageRoot: HTMLElement | null,
  reduce: boolean,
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
    const rect = range.getBoundingClientRect()
    window.scrollBy({ top: rect.top - window.innerHeight / 3, behavior: reduce ? 'auto' : 'smooth' })
    const timers = (reduce ? [0] : FLASH_PULSES).map((at, i) =>
      window.setTimeout(() => setFlash(i % 2 === 0 ? item.key : null), at),
    )
    timers.push(window.setTimeout(() => setFlash(null), FLASH_MS))
    return () => {
      for (const t of timers) window.clearTimeout(t)
      setFlash(null)
    }
  }, [hash, pageItems, pageRoot, path, reduce, setFlash])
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
function useListenHere(
  view: ReaderView,
  audio: AudiobookPlayer | null,
  embedded: boolean,
  intent: NavigationIntent,
  byClip: boolean,
) {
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
    intent.send({ type: 'voiceTurned' })
    router.navigate({ href: playingChapter, replace: true }).catch(() => intent.send({ type: 'voiceTurnFailed' }))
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
 * paired audiobook is loaded in the player. Once the server says the pair has none, it asks no more.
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
    const wanted: ({ chapter: number } | { episode: string })[] = [{ chapter }]
    if (episode !== null) wanted.push({ episode })
    for (const of of wanted) {
      const key = 'chapter' in of ? `chapter:${of.chapter}` : `episode:${of.episode}`
      if (ask.none || ask.keys.has(key)) continue
      ask.keys.add(key)
      /** Started in a promise, so a call that throws at once only means no clips, never a broken reader. */
      Promise.resolve({ data: { book, ...of } })
        .then((options) => getOverlayClips(options))
        .then(
          (state) => {
            if (state?.state === 'none') ask.none = true
            if (state?.state !== 'ready' || ask !== asked.current) return
            setLoaded((current) => {
              const clips = current.book === book ? current.clips : NO_CLIPS
              return {
                book,
                clips:
                  'chapter' in of
                    ? { ...clips, byChapter: new Map(clips.byChapter).set(of.chapter, state.clips) }
                    : { ...clips, byEpisode: new Map(clips.byEpisode).set(of.episode, state.clips) },
              }
            })
          },
          () => {},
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
  reduce,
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
  /** Whether to scroll the narrated sentence into view at once, not smoothly. */
  reduce: boolean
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
    if (range && following) keepSpokenInView(range, reduce)
  }, [markRoot, narrated, following, reduce, readingAloud])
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
    if (column?.current && shown.nav.dots.some((d) => d.href === clipPage)) {
      column.current.reveal(clipPage, { scroll: false })
      return
    }
    const chapter = shown.toc.find((t) => clipPage === t.href || clipPage.startsWith(`${t.href}/`))?.href
    if (chapter) follow(chapter)
    intent.send({ type: 'voiceTurned' })
    router.navigate({ href: clipPage, replace: true }).catch(() => intent.send({ type: 'voiceTurnFailed' }))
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
 * foot, it is scrolled to the middle.
 */
function keepSpokenInView(range: Range, reduce: boolean) {
  const rect = range.getBoundingClientRect()
  if (rect.top < 80 || rect.bottom > window.innerHeight - 160)
    window.scrollBy({ top: rect.top + rect.height / 2 - window.innerHeight / 2, behavior: reduce ? 'auto' : 'smooth' })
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

function useVoiceOnPage(
  view: ReaderView,
  roots: ReadonlyMap<string, HTMLElement>,
  viewFor: (path: string) => ReaderView | null,
  embedded: boolean,
  column: React.RefObject<ColumnHandle | null> | null,
  intent: NavigationIntent,
  reduce: boolean,
) {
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
    if (range && following) keepSpokenInView(range, reduce)
  }, [voiceRoot, utterance, following, reduce])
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
    if (column?.current && view.nav.dots.some((d) => d.href === voiceHref)) {
      column.current.reveal(voiceHref, { scroll: false })
      return
    }
    intent.send({ type: 'voiceTurned' })
    router
      .navigate({ href: voiceHref, replace: true })
      .catch(() => intent.send({ type: 'voiceTurnFailed' }))
      .finally(() => {
        if (turningTo.current === voiceHref) turningTo.current = null
      })
  }, [voiceHref, voiceHere, following, readAloud.status, router, column, view.nav.dots, intent])
  useEffect(() => {
    if (!following) turningTo.current = null
  }, [following])

  useScrollAway(column !== null && following && voiceOnBook, stopFollowing)

  const voicePlacesPage = useCallback((href: string) => followingRef.current && voiceHref === href, [voiceHref])

  return { canReadAloud, readingHere, readAloudHere, readAloudFrom, stopFollowing, voicePlacesPage }
}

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
