import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link, useBlocker, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, ClipboardPaste, Plus, Trash2 } from 'lucide-react'
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { isPlainClick } from '~/client/components/AppLink'
import { Button, Notice } from '~/client/features/account/ui'
import { newSessionId } from '~/client/features/reading-stats/tracker'
import { cn } from '~/client/lib/cn'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { AiProvider } from '~/shared/lib/ai-models'
import type { EditorNote, NoteLinkRequest } from '~/shared/notes/contract'
import { EMPTY_PAGE, type NotePage, notePageOf, pointCount, type Stroke } from '~/shared/notes/format'
import { MAX_NOTE_PAGES_PER_USER, MAX_NOTES_PER_USER, MAX_PAGES_PER_NOTE } from '~/shared/notes/limits'
import { PAGE_HEIGHT } from '~/shared/notes/page'
import { type PageColorChoice, resolvePageColor } from '~/shared/notes/palette'
import { openStripHeight } from '~/shared/notes/strip'
import { DEFAULT_TEMPLATE, type PageTemplate, templateOf } from '~/shared/notes/templates'
import { Autosave, type SaveResult, type SaveStatus } from './autosave'
import { ERASER_RADIUS, strokesHitBy } from './canvas/eraser'
import { clampMove, clampScale, moveStrokes, recolourStrokes, scaleStrokes, selectionBox } from './canvas/transform'
import { DeleteNote } from './DeleteNote'
import { ExportNote } from './ExportNote'
import {
  addPage,
  addStrokes,
  canRedo,
  canUndo,
  type EditorPage,
  eraseStrokes,
  type History,
  movePage,
  redo,
  redoPageId,
  removePage,
  replaceStrokes,
  setTemplate,
  startHistory,
  undo,
  undoPageId,
} from './history'
import { copiedInk, copyInk, pastedInk, subscribeToInk } from './ink-clipboard'
import { NoteAi } from './NoteAi'
import { NewNoteLinkLine, NoteLinkLine } from './NoteLinkLine'
import { NoteTitle } from './NoteTitle'
import { isCurrentText } from './note-ai-loop'
import { noteName } from './note-dates'
import type { NoteProblem } from './notes-client'
import { createNote, readNote, renameNote, saveNotePage, setNotePages, setNotesPageColor } from './notes-client'
import { PageCanvas, paperStyle } from './PageCanvas'
import { PageMenu } from './PageMenu'
import { PageSlot } from './PageSlot'
import { PageTextPanel, usePageTexts } from './PageTextPanel'
import { isFull, pageRoom } from './room'
import { type SelectionActions, SelectionBox } from './SelectionBox'
import { afterStep, planSave, type SavedNote, type SaveStep, storedMatches } from './save-plan'
import { Divider, PageColorPicker, Toolbar } from './Toolbar'
import { INITIAL_TOOLS, modeOf, type ToolState } from './tools'
import { useSiteDark } from './use-site-dark'

const NOTHING_ERASED: ReadonlySet<Stroke> = new Set()

/**
 * No strokes, one list for all: the clipboard as the server renders the page, and the selection of every page without
 * one, so those pages' props keep their identity and their canvases aren't drawn again.
 */
const NO_INK: readonly Stroke[] = []

/** How far Duplicate puts the copies right and down from the strokes, in page units (5 mm). */
const DUPLICATE_OFFSET = 50

const STATUS_TEXT: Record<SaveStatus, MessageDescriptor | null> = {
  idle: null,
  saving: msg`Saving…`,
  saved: msg`Saved`,
  retrying: msg`Couldn’t save, retrying`,
  conflict: msg`Not saved`,
  stopped: msg`Not saved`,
}

/**
 * Why saving stopped, for a refusal a retry can't fix, with the account's limits written for `locale`. A conflict has
 * its own notice, with its reload offer.
 */
export function stoppedText(problem: Exclude<NoteProblem, 'conflict'>, locale: string): MessageDescriptor {
  const notes = MAX_NOTES_PER_USER.toLocaleString(locale)
  const pages = MAX_NOTE_PAGES_PER_USER.toLocaleString(locale)
  const texts: Record<Exclude<NoteProblem, 'conflict'>, MessageDescriptor> = {
    quota: msg`You already have ${notes} notes, the most one account can keep, so this one wasn’t saved. Delete a note you no longer need, then start this one again.`,
    page_quota: msg`Your notes already hold ${pages} pages, the most one account can keep, so this change wasn’t saved. Delete pages or notes you no longer need to make room.`,
    too_large: msg`This note is larger than a note may be, so its latest changes weren’t saved.`,
    invalid: msg`This note couldn’t be saved: the page wasn’t understood. Reload it to go on from its last saved version.`,
    not_found: msg`This note was deleted, perhaps in another tab, so it can’t be saved.`,
    signed_out: msg`You were signed out, so this note can’t be saved. Sign in again in another tab, then reload this one.`,
    linked: msg`This highlight already has a note, so this one wasn’t saved.`,
    limited: msg`This note can’t be saved right now. Try again in a minute.`,
    offline: msg`This note can’t be saved without a connection.`,
    failed: msg`This note couldn’t be saved. Try again in a few minutes.`,
  }
  return texts[problem]
}

/** A new note's create refused as not found: the book or the highlight it was to be attached to is gone. */
const PLACE_NOT_FOUND = msg`The place in the book this note was for can’t be found, so the note wasn’t saved. Start it again from the book.`

/** Where a new note is to be attached, sent with its create, and the book's title to name until then. */
export interface NoteAttachment {
  link: NoteLinkRequest
  bookTitle: string
}

/**
 * The strokes selected on one page, by stroke object as `hidden` keeps the erased ones, and a count of selections made,
 * which moves focus to the selection's box each time one is made.
 */
interface Selection {
  pageId: string
  strokes: ReadonlySet<Stroke>
  made: number
}

/** Where in `strokes` each of `touched` still is; one an undo or redo took away meanwhile has no place. */
function placesOf(strokes: readonly Stroke[], touched: ReadonlySet<Stroke>): Set<number> {
  const places = new Set<number>()
  strokes.forEach((stroke, index) => {
    if (touched.has(stroke)) places.add(index)
  })
  return places
}

/**
 * What became of a step whose answer was lost, sent on `revision`: `'stored'` when the note holds what it sent one
 * revision on, `'missed'` when the note is still at that revision, and `'conflict'` for anything else, a save from
 * elsewhere. A note that couldn't be read answers `'unread'`, to try again.
 */
async function lostStep(id: string, revision: number, sent: SaveStep) {
  const stored = await readNote(id)
  if (!stored.ok) return 'unread'
  if (stored.value.revision === revision) return 'missed'
  return stored.value.revision === revision + 1 && storedMatches(sent, stored.value.pages) ? 'stored' : 'conflict'
}

/** The pages a note opens with: its stored ones, or one empty page with a new id, ruled with `template`. */
function openingPages(note: EditorNote | null, template: PageTemplate): EditorPage[] {
  const stored = note?.pages ?? []
  if (stored.length === 0) return [{ id: newSessionId(), strokes: [], template }]
  return stored.map(({ id, page }) => ({ id, strokes: page.strokes, template: templateOf(page) }))
}

/** What the server holds once `pages` are stored, sharing their stroke lists so a save plan sees them as saved. */
const savedAs = (pages: readonly EditorPage[]): SavedNote => ({
  order: pages.map((page) => page.id),
  strokes: new Map(pages.map((page) => [page.id, page.strokes])),
  templates: new Map(pages.map((page) => [page.id, page.template])),
})

/** A note whose pages aren't known: every page is sent, the page list first. */
const UNKNOWN: SavedNote = { order: [], strokes: new Map(), templates: new Map() }

const strokesOn = (pages: readonly EditorPage[], pageId: string) =>
  pages.find((page) => page.id === pageId)?.strokes ?? []

/**
 * A page to bring into view once it is rendered: always, as after Add page, or only when it is off screen. `focus`
 * moves focus to it, to the menu button that moved it (`up` or `down`, or the page when that button is gone), so a
 * keyboard isn't left on a button that went away.
 */
interface Shown {
  pageId: string
  always: boolean
  focus?: 'page' | 'up' | 'down'
}

function showPage({ pageId, always, focus }: Shown): void {
  const slot = document.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(pageId)}"]`)
  if (!slot) return
  /** Beside the reader the note scrolls in its panel, not the window. */
  const scroller = slot.closest<HTMLElement>('[data-note-scroller]')
  /** The sticky toolbar covers the top of the screen, three rows tall on a phone, so a page shows below it. */
  const covered = (scroller ?? document).querySelector('[data-note-toolbar]')?.getBoundingClientRect().bottom ?? 0
  const bottom = scroller?.getBoundingClientRect().bottom ?? window.innerHeight
  const rect = slot.getBoundingClientRect()
  if (always || rect.bottom < covered || rect.top > bottom)
    (scroller ?? window).scrollBy({ top: rect.top - covered - 12 })
  if (!focus) return
  const button = focus === 'page' ? null : slot.querySelector<HTMLElement>(`[data-move="${focus}"]`)
  ;(button ?? slot).focus({ preventScroll: true })
}

/** How the editor works with the reader whose text it is in, in its `strip` layout. */
export interface StripOptions {
  /** Whether a finger draws, rather than scrolls. */
  fingers: boolean
  /** Called as a pen goes down on the paper. */
  onPen: () => void
  /** Called once the paper is laid out, and each time it has grown. */
  onGrown: () => void
  /** Whether an address leaves the strip where it is, as another page of the scroll layout's column does. */
  staysOpen: (pathname: string) => boolean
  /** Opens the note where pages can be added, once its changes are saved. */
  onOpenNote: () => void
  /** Called when the reader stays, asked whether to leave changes that couldn't be saved. */
  onStayed: () => void
  /** What sits at the end of the row under the paper, such as Done. */
  controls: ReactNode
}

/** What the reader asks of an editor open in its text. */
export interface NoteEditorHandle {
  /**
   * Saves what is left now, and answers whether all of it is saved, false as soon as a save fails, and whether anything
   * changed since the note opened or was last settled, so what shows it elsewhere is out of date. `revision` is the
   * note's as last saved.
   */
  settle: () => Promise<{ saved: boolean; changed: boolean; revision: number }>
  /** The note's first page as it is now. */
  page: () => NotePage
  /** Ends without saving, as once the note is deleted. */
  discard: () => void
}

interface SavedState {
  id: string | null
  revision: number
  note: SavedNote
}

interface SaveContext {
  historyRef: RefObject<History>
  savedRef: RefObject<SavedState>
  unanswered: RefObject<{ step: SaveStep; revision: number } | null>
  newTemplate: RefObject<PageTemplate>
  newIdRef: RefObject<string | null>
  titleRef: RefObject<string | null>
  attachRef: RefObject<NoteAttachment | null>
  onLinked: (noteId: string) => void
  onCreated: (newId: string) => void
}

async function sendSaveStep(context: SaveContext, id: string, step: SaveStep): Promise<SaveResult> {
  const { revision } = context.savedRef.current
  const saved =
    step.kind === 'order'
      ? await setNotePages(id, step.pages, revision)
      : await saveNotePage(id, step.pageId, step.page, revision)
  if (!saved.ok) {
    if (saved.problem === 'offline' || saved.problem === 'failed') context.unanswered.current = { step, revision }
    return saved
  }
  context.unanswered.current = null
  context.savedRef.current = {
    id,
    revision: saved.value.revision,
    note: afterStep(context.savedRef.current.note, step),
  }
  return { ok: true }
}

/** Sends the steps that bring the server to the editor's pages, in order, each on the revision the last answered. */
async function sendSaveSteps(context: SaveContext, id: string): Promise<SaveResult> {
  /**
   * A step whose answer was lost is settled before the next plan, which is made against what the server holds: an
   * Undo since may have taken the change back, and only the server still has it.
   */
  const lost = context.unanswered.current
  if (lost) {
    const outcome = await lostStep(id, lost.revision, lost.step)
    if (outcome === 'unread') return { ok: false, problem: 'offline' }
    if (outcome === 'conflict') return { ok: false, problem: 'conflict' }
    context.unanswered.current = null
    if (outcome === 'stored') {
      context.savedRef.current = {
        id,
        revision: lost.revision + 1,
        note: afterStep(context.savedRef.current.note, lost.step),
      }
    }
  }
  for (const step of planSave(context.savedRef.current.note, context.historyRef.current.pages)) {
    const sent = await sendSaveStep(context, id, step)
    if (!sent.ok) return sent
  }
  return { ok: true }
}

/** Creates a new note on its first change, then sends every changed page in order. */
async function saveNotePages(context: SaveContext): Promise<SaveResult> {
  const { pages } = context.historyRef.current
  const { id } = context.savedRef.current
  if (id !== null) return sendSaveSteps(context, id)
  /** A new note as it opened, or put back so by Undo, isn't worth keeping. */
  const [first] = pages
  if (pages.length === 1 && first?.strokes.length === 0 && first.template === context.newTemplate.current)
    return { ok: true }
  const newId = context.newIdRef.current as string
  const sentTitle = context.titleRef.current
  /**
   * The create names the pages and holds no ink: with several pages drawn before it goes, as offline, their ink could
   * outgrow the request limit. The ink follows one page a request, with the page's template.
   */
  const blank = pages.map((page) => ({ id: page.id, strokes: [], template: DEFAULT_TEMPLATE }))
  const sentPages = blank.map((page) => ({ id: page.id, page: EMPTY_PAGE }))
  const sentLink = context.attachRef.current?.link
  const body = {
    id: newId,
    pages: sentPages,
    ...(sentTitle === null ? {} : { title: sentTitle }),
    ...(sentLink ? { link: sentLink } : {}),
  }
  const created = await createNote(body)
  if (!created.ok) {
    if (created.problem === 'linked') context.onLinked(created.noteId)
    return created
  }
  /** A title given while the note was being made went with neither the create nor a rename, so it goes now. */
  if (context.titleRef.current !== sentTitle) void renameNote(newId, context.titleRef.current)
  /** A create sent before went through, with pages added since unknown to it: every page is sent again. */
  const stored = created.value.existed ? UNKNOWN : savedAs(blank)
  context.savedRef.current = { id: newId, revision: created.value.revision, note: stored }
  context.onCreated(newId)
  return sendSaveSteps(context, newId)
}

/**
 * Owns the note's background autosave scheduler, revision tracking, lost-answer recovery, visibility flushing, and
 * settle/dispose operations. The `Autosave` instance is created inside `useEffect` so React 19 `<Activity>` hide/show
 * cycles get a fresh scheduler serialized through the persistent `underWay` ref.
 */
function useNoteAutosave({
  note,
  initialPages,
  historyRef,
  newTemplate,
  title,
  attach,
  onNoteCreated,
  onSettled,
}: {
  note: EditorNote | null
  initialPages: readonly EditorPage[]
  historyRef: RefObject<History>
  newTemplate: RefObject<PageTemplate>
  title: string | null
  attach: NoteAttachment | null
  onNoteCreated: (newId: string) => void
  onSettled?: () => void
}) {
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [stopped, setStopped] = useState<NoteProblem | null>(null)
  /** The note a new note's highlight has already, when its create was refused for it. */
  const [linkedTo, setLinkedTo] = useState<string | null>(null)
  /**
   * The note's id, revision and pages as the server last answered them. The first render's pages are what the server
   * holds, so the plan sees them as saved.
   */
  const savedRef = useRef<SavedState>({
    id: note?.id ?? null,
    revision: note?.revision ?? 0,
    note: note?.pages.length ? savedAs(initialPages) : UNKNOWN,
  })
  /** The id the note will have, chosen here so that a create sent again after a lost answer finds the same note. */
  const newIdRef = useRef(note === null ? newSessionId() : null)
  /** A title given before the first change goes with the note when it is made. */
  const titleRef = useRef(title)
  titleRef.current = title
  const attachRef = useRef(attach)
  const onNoteCreatedRef = useRef(onNoteCreated)
  onNoteCreatedRef.current = onNoteCreated
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled
  /**
   * The scheduler is made in the effect, not kept from the first render: React may run an effect's cleanup and then the
   * effect again while keeping the component's state, as when it hides and shows it, and a disposed one never saves.
   */
  const autosaveRef = useRef<Autosave | null>(null)
  /**
   * The save under way, whichever scheduler started it: one made again after React re-ran the effect waits for it, so
   * two saves never race on the same revision.
   */
  const underWay = useRef<Promise<unknown> | null>(null)
  /** A step whose save got no answer, and the revision it was sent on: it may have been stored all the same. */
  const unanswered = useRef<{ step: SaveStep; revision: number } | null>(null)
  /** Whether the last save that ended failed, and who waits to hear that one has. */
  const saveFailed = useRef(false)
  const toldOfFailure = useRef<(() => void)[]>([])
  /** Whether a change was made since the note opened, or since `settle` saved them all. */
  const changedSince = useRef(false)

  useEffect(() => {
    const context: SaveContext = {
      historyRef,
      savedRef,
      unanswered,
      newTemplate,
      newIdRef,
      titleRef,
      attachRef,
      onLinked: setLinkedTo,
      onCreated: (newId) => onNoteCreatedRef.current(newId),
    }
    const autosave = new Autosave({
      onStatus: (next) => {
        setStatus(next)
        if (next === 'saved') saveFailed.current = false
        if (next === 'retrying' || next === 'conflict' || next === 'stopped') {
          saveFailed.current = true
          for (const tell of toldOfFailure.current.splice(0)) tell()
        }
        if (next === 'stopped') setStopped(autosave.problem)
      },
      save: async (): Promise<SaveResult> => {
        if (underWay.current) await underWay.current
        const saving = saveNotePages(context)
        const settled = saving
          .catch(() => undefined)
          .then(() => {
            if (underWay.current === settled) underWay.current = null
          })
        underWay.current = settled
        return saving
      },
    })
    autosaveRef.current = autosave
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden') autosave.flush()
    }
    document.addEventListener('visibilitychange', saveWhenHidden)
    return () => {
      document.removeEventListener('visibilitychange', saveWhenHidden)
      autosave.close()
      autosaveRef.current = null
      if (changedSince.current) void autosave.whenSaved().then(() => onSettledRef.current?.())
    }
  }, [historyRef, newTemplate])

  const whenSaved = () => autosaveRef.current?.whenSaved() ?? Promise.resolve(false)

  const settle = async () => {
    const failed = new Promise<boolean>((resolve) => toldOfFailure.current.push(() => resolve(false)))
    const saved = await Promise.race([whenSaved(), failed])
    const changed = changedSince.current
    if (saved) changedSince.current = false
    return { saved, changed, revision: savedRef.current.revision }
  }

  const notifyChanged = () => {
    changedSince.current = true
    autosaveRef.current?.changed()
  }

  const dispose = () => {
    autosaveRef.current?.dispose()
  }

  const discard = () => {
    changedSince.current = false
    autosaveRef.current?.dispose()
  }

  return {
    status,
    stopped,
    linkedTo,
    savedRef,
    whenSaved,
    settle,
    notifyChanged,
    dispose,
    discard,
    hasUnsaved: () => autosaveRef.current?.unsaved ?? false,
    hasSaveFailed: () => saveFailed.current,
  }
}

/** The selected strokes and their places on their page, in page order: the ones still there. */
function resolveSelected(pages: readonly EditorPage[], current: Selection): { places: number[]; strokes: Stroke[] } {
  const strokes = strokesOn(pages, current.pageId)
  const places = [...placesOf(strokes, current.strokes)].sort((a, b) => a - b)
  return { places, strokes: places.map((index) => strokes[index] as Stroke) }
}

/** Moves `strokes` by `(dx, dy)` page units, clamped to the page's edges. */
function moveSelectionStrokes(strokes: Stroke[], dx: number, dy: number): Stroke[] {
  const [x, y] = clampMove(selectionBox(strokes), dx, dy)
  return x === 0 && y === 0 ? strokes : moveStrokes(strokes, x, y)
}

/**
 * Scales `strokes` by `factor` about a point of their box (`origin` choosing top-left for the handle or centre for
 * `+` and `-`), kept from 0.2 to 5 and on the page.
 */
function scaleSelectionStrokes(strokes: Stroke[], factor: number, origin: 'topLeft' | 'centre'): Stroke[] {
  const box = selectionBox(strokes)
  const about: [number, number] =
    origin === 'topLeft' ? [box.minX, box.minY] : [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2]
  const kept = clampScale(box, about, factor)
  return kept === 1 ? strokes : scaleStrokes(strokes, about, kept)
}

/** Whether a page holding `existing` strokes has room for all of `copies`. */
function hasRoomForStrokes(existing: readonly Stroke[], copies: readonly Stroke[]): boolean {
  const room = pageRoom(existing)
  const points = copies.reduce((sum, stroke) => sum + pointCount(stroke), 0)
  return copies.length <= room.strokes && points <= room.points
}

/**
 * Manages lasso selection, move/scale/recolour/delete/duplicate actions, the tab-local ink clipboard, page-room
 * warnings, and screen-reader copy announcements.
 */
function useInkSelection({
  historyRef,
  commitHistory,
  status,
}: {
  historyRef: RefObject<History>
  commitHistory: (next: (current: History) => History) => void
  status: SaveStatus
}) {
  const { t } = useLingui()
  const [selection, setSelection] = useState<Selection | null>(null)
  const selectionsMade = useRef(0)
  /** The selection whose box last took focus, by its `made`. */
  const focusedSelection = useRef(0)
  /** The page a duplicate or paste was refused on for want of room, which says so until the next change. */
  const [noRoom, setNoRoom] = useState<string | null>(null)
  /** Said to a screen reader after a copy, as nothing else on the page shows it. */
  const [copied, setCopied] = useState('')
  /** The page last drawn on, erased or selected on: where Ctrl or ⌘ + V pastes when nothing is selected. */
  const lastPage = useRef<string | null>(null)
  const clipboard = useSyncExternalStore(subscribeToInk, copiedInk, () => NO_INK)

  const change = (next: (current: History) => History) => {
    setNoRoom(null)
    commitHistory(next)
  }

  /**
   * Clears the selection. When focus was on its box or bar, which go with it, focus moves to its page, so a keyboard
   * isn't dropped to the top of the document.
   */
  const dropSelection = () => {
    if (!selection) return
    const hadFocus = document.activeElement?.closest('[data-selection-layer]')
    setSelection(null)
    if (!hadFocus) return
    document
      .querySelector<HTMLElement>(`[data-page-id="${CSS.escape(selection.pageId)}"]`)
      ?.focus({ preventScroll: true })
  }

  /** Selects `strokes` on a page and moves focus to the box, or clears the selection when there are none. */
  const select = (pageId: string, strokes: readonly Stroke[]) => {
    lastPage.current = pageId
    if (strokes.length === 0) {
      dropSelection()
      return
    }
    selectionsMade.current++
    setSelection({ pageId, strokes: new Set(strokes), made: selectionsMade.current })
  }

  /** Changes the selected strokes in place, as one change, and keeps the new strokes selected. */
  const reshape = (transform: (strokes: Stroke[]) => Stroke[]) => {
    if (!selection) return
    const { places, strokes } = resolveSelected(historyRef.current.pages, selection)
    if (places.length === 0) return
    const next = transform(strokes)
    change((current) => replaceStrokes(current, selection.pageId, places, next))
    setSelection({ ...selection, strokes: new Set(next) })
  }

  /** Moves the selection by `dx` and `dy` page units, as far as the page's edges. */
  const moveSelection = (dx: number, dy: number) => reshape((strokes) => moveSelectionStrokes(strokes, dx, dy))

  /**
   * Scales the selection by `factor` about a point of its box, `origin` choosing which, kept from 0.2 to 5 and on the
   * page: its top left for the handle, which the pointer drags from there, or its centre for `+` and `-`.
   */
  const scaleSelection = (factor: number, origin: 'topLeft' | 'centre') =>
    reshape((strokes) => scaleSelectionStrokes(strokes, factor, origin))

  const deleteSelection = () => {
    if (!selection) return
    const { places } = resolveSelected(historyRef.current.pages, selection)
    change((current) => eraseStrokes(current, selection.pageId, new Set(places)))
    dropSelection()
  }

  /**
   * Adds copies to the end of a page as one change and selects them, or, when the page hasn't room for them, adds
   * nothing and says so on that page.
   */
  const addCopies = (pageId: string, copies: Stroke[]) => {
    if (copies.length === 0) return
    if (!hasRoomForStrokes(strokesOn(historyRef.current.pages, pageId), copies)) {
      setNoRoom(pageId)
      return
    }
    change((current) => addStrokes(current, pageId, copies))
    select(pageId, copies)
  }

  const duplicateSelection = () => {
    if (!selection) return
    const { strokes } = resolveSelected(historyRef.current.pages, selection)
    addCopies(
      selection.pageId,
      moveStrokes(strokes, ...clampMove(selectionBox(strokes), DUPLICATE_OFFSET, DUPLICATE_OFFSET)),
    )
  }

  const copySelection = () => {
    if (!selection) return
    const { strokes } = resolveSelected(historyRef.current.pages, selection)
    copyInk(strokes)
    const count = strokes.length
    setCopied(t`${plural(count, { one: '# stroke copied', other: '# strokes copied' })}`)
  }

  /** Pastes the copied ink onto a page, where it was copied from. */
  const paste = (pageId: string) => addCopies(pageId, pastedInk())

  /** The page Ctrl or ⌘ + V pastes onto: the selection's, else the one last drawn on, else the first. */
  const pastePage = (): string | undefined => {
    const { pages } = historyRef.current
    const last = pages.find((candidate) => candidate.id === lastPage.current)
    return selection?.pageId ?? last?.id ?? pages[0]?.id
  }

  const selectionActions: SelectionActions = {
    onDelete: deleteSelection,
    onClear: dropSelection,
    onMove: moveSelection,
    onScale: (factor) => scaleSelection(factor, 'centre'),
    onRecolour: (ink) => reshape((strokes) => recolourStrokes(strokes, ink)),
    onCopy: copySelection,
    onDuplicate: duplicateSelection,
  }

  /** The selection goes when saving stops: the note can't change until it is reloaded. */
  const onSavingStopped = useEffectEvent(dropSelection)
  useEffect(() => {
    if (status === 'conflict' || status === 'stopped') onSavingStopped()
  }, [status])

  return {
    selection,
    focusedSelection,
    noRoom,
    copied,
    clipboard,
    change,
    clearSelection: () => setSelection(null),
    noteActivePage: (pageId: string) => {
      lastPage.current = pageId
    },
    select,
    moveSelection,
    scaleSelection,
    dropSelection,
    copySelection,
    paste,
    pastePage,
    selectionActions,
  }
}

/** Why the changes here aren't saved, when they can't be. */
function SaveNotices({
  status,
  stopped,
  noteId,
  attach,
  linkedTo,
  locale,
  onReload,
}: {
  status: SaveStatus
  stopped: NoteProblem | null
  noteId: string | null
  attach: NoteAttachment | null
  linkedTo: string | null
  locale: string
  onReload: () => void
}) {
  const { t } = useLingui()
  return (
    <>
      {status === 'conflict' && (
        <Notice kind="error" data-testid="note-conflict">
          <Trans>
            This note was changed in another tab or on another device, so the changes here weren’t saved over it.
          </Trans>{' '}
          <Button type="button" variant="secondary" className="mt-2 h-10" onClick={onReload} data-testid="note-reload">
            {t`Reload the note`}
          </Button>
        </Notice>
      )}
      {status === 'stopped' && stopped !== null && stopped !== 'conflict' && (
        <Notice kind="error" data-testid="note-not-saved">
          {t(stopped === 'not_found' && noteId === null && attach ? PLACE_NOT_FOUND : stoppedText(stopped, locale))}
          {stopped === 'linked' && linkedTo !== null && (
            <>
              {' '}
              <Link
                to="/account/notes/$id"
                params={{ id: linkedTo }}
                className="font-medium underline underline-offset-2"
                data-testid="note-linked-open"
              >
                {t`Open that note`}
              </Link>
            </>
          )}
        </Notice>
      )}
    </>
  )
}

/** Paste and Select all, with the Select tool in hand. */
function PageInkButtons({
  selecting,
  hasClipboard,
  hasStrokes,
  number,
  onPaste,
  onSelectAll,
}: {
  selecting: boolean
  hasClipboard: boolean
  hasStrokes: boolean
  number: number
  onPaste: () => void
  onSelectAll: () => void
}) {
  const { t } = useLingui()
  if (!selecting) return null
  return (
    <>
      {hasClipboard && (
        <Button
          type="button"
          variant="secondary"
          className="h-9 px-3 text-[13.5px]"
          aria-label={t`Paste on page ${number}`}
          onClick={onPaste}
          data-testid="note-page-paste"
        >
          <ClipboardPaste className="size-4" aria-hidden />
          {t`Paste`}
        </Button>
      )}
      <Button
        type="button"
        variant="secondary"
        className="h-9 px-3 text-[13.5px]"
        aria-label={t`Select all on page ${number}`}
        disabled={!hasStrokes}
        onClick={onSelectAll}
        data-testid="note-select-all"
      >
        {t`Select all`}
      </Button>
    </>
  )
}

/** Warning shown on a page when duplicated or pasted ink doesn't fit. */
function NoRoomNotice({ number }: { number: number }) {
  return (
    <Notice kind="warning" data-testid="note-paste-full">
      <Trans>Page {number} hasn’t room for these strokes. Erase something, or paste onto another page.</Trans>
    </Notice>
  )
}

/**
 * Tracks strokes touched during an in-progress eraser drag, hiding them immediately and committing a single erase
 * history step when the drag ends (or restoring them if a stylus takes over from a palm).
 */
function useEraseDrag({
  historyRef,
  onActivePage,
  onCommitErase,
}: {
  historyRef: RefObject<History>
  onActivePage: (pageId: string) => void
  onCommitErase: (pageId: string, touched: ReadonlySet<Stroke>) => void
}) {
  const erasing = useRef<ReadonlySet<Stroke>>(NOTHING_ERASED)
  const [hidden, setHidden] = useState<ReadonlySet<Stroke>>(NOTHING_ERASED)

  const onErase = (pageId: string, path: number[] | null) => {
    onActivePage(pageId)
    if (path === null) {
      const touched = erasing.current
      erasing.current = NOTHING_ERASED
      setHidden(NOTHING_ERASED)
      if (touched.size > 0) onCommitErase(pageId, touched)
      return
    }
    const strokes = strokesOn(historyRef.current.pages, pageId)
    const hit = [...strokesHitBy(strokes, path, ERASER_RADIUS)].map((index) => strokes[index] as Stroke)
    const fresh = hit.filter((stroke) => !erasing.current.has(stroke))
    if (fresh.length === 0) return
    erasing.current = new Set([...erasing.current, ...fresh])
    setHidden(erasing.current)
  }

  /** Shows the strokes a palm was erasing again, as the pen has taken over. */
  const onEraseDropped = () => {
    erasing.current = NOTHING_ERASED
    setHidden(NOTHING_ERASED)
  }

  return { hidden, onErase, onEraseDropped }
}

/**
 * Blocks leaving a note with unsaved changes (or failed saves in a strip), while allowing page turns beside the reader
 * and reloads/deletes that explicitly mark `leaving`.
 */
function useNoteLeaveGuard({
  panel,
  strip,
  unsaved,
  hasSaveFailed,
  leaving,
}: {
  panel: boolean
  strip?: StripOptions
  unsaved: () => boolean
  hasSaveFailed: () => boolean
  leaving: RefObject<boolean>
}) {
  const { t } = useLingui()
  const asksToLeave = (pathname: string) => {
    if (panel) return false
    return strip ? hasSaveFailed() && !leaving.current && !strip.staysOpen(pathname) : unsaved()
  }
  useBlocker({
    shouldBlockFn: ({ next }) => {
      if (!asksToLeave(next.pathname) || window.confirm(t`This note has changes that aren’t saved yet. Leave anyway?`))
        return false
      strip?.onStayed()
      return true
    },
    enableBeforeUnload: unsaved,
  })
}

/** Runs a matching editor-wide keyboard shortcut and returns whether one was handled. */
function runEditorShortcut(
  event: KeyboardEvent<HTMLElement>,
  tool: ToolState['tool'],
  ink: ReturnType<typeof useInkSelection>,
): boolean {
  const command = (event.ctrlKey || event.metaKey) && !event.shiftKey ? event.key.toLowerCase() : null
  if (command === 'c' && ink.selection) {
    ink.copySelection()
    return true
  }
  if (command === 'v' && tool === 'select' && ink.clipboard.length > 0) {
    const pageId = ink.pastePage()
    if (pageId) ink.paste(pageId)
    return true
  }
  if (event.key === 'Escape' && ink.selection) {
    ink.dropSelection()
    return true
  }
  return false
}

/**
 * Keys that work from anywhere in the editor but a text field: Escape clears the selection, Ctrl or ⌘ + C copies it,
 * and, with the Select tool in hand, Ctrl or ⌘ + V pastes the copied ink.
 */
function handleEditorKey(
  event: KeyboardEvent<HTMLElement>,
  { tool, ink }: { tool: ToolState['tool']; ink: ReturnType<typeof useInkSelection> },
): void {
  if (event.defaultPrevented || event.altKey) return
  if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"]')) return
  if (runEditorShortcut(event, tool, ink)) event.preventDefault()
}

/** Top chrome of the note page and side panel: back link, title, save/copy status, AI, Export, and Delete. */
function NoteEditorHeader({
  panel,
  name,
  title,
  noteId,
  statusText,
  copied,
  aiProvider,
  pages,
  pageTexts,
  link,
  pageColor,
  whenSaved,
  onRename,
  onShowPage,
  onDeleted,
}: {
  panel: boolean
  name: string
  title: string | null
  noteId: string | null
  statusText: MessageDescriptor | null
  copied: string
  aiProvider?: AiProvider
  pages: readonly EditorPage[]
  pageTexts: ReturnType<typeof usePageTexts>
  link: EditorNote['link']
  pageColor: ReturnType<typeof resolvePageColor>
  whenSaved: () => Promise<boolean>
  onRename: (next: string | null) => Promise<boolean>
  onShowPage: (pageId: string) => void
  onDeleted: () => void
}) {
  const { t } = useLingui()
  return (
    <>
      {!panel && (
        <Link
          to="/account/notes"
          className="mb-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-muted transition hover:text-ink"
          data-testid="note-back"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t`Notes`}
        </Link>
      )}
      <div
        className={panel ? 'mb-3 flex items-center justify-end gap-2' : 'mb-4 flex items-center justify-between gap-3'}
      >
        {!panel && <NoteTitle name={name} title={title} onRename={onRename} />}
        <div className="flex shrink-0 items-center gap-2">
          <p
            role="status"
            aria-label={t`Save status`}
            className="text-[13.5px] text-muted"
            data-testid="note-save-status"
          >
            {statusText && t(statusText)}
          </p>
          <p role="status" className="sr-only" data-testid="note-copied">
            {copied}
          </p>
          {!panel && noteId !== null && aiProvider && (
            <NoteAi
              noteId={noteId}
              provider={aiProvider}
              pages={pages}
              texts={pageTexts.texts}
              link={link}
              whenSaved={whenSaved}
              onText={pageTexts.keep}
              onShowPage={onShowPage}
            />
          )}
          {!panel && (
            <ExportNote
              pages={pages}
              texts={pages.map((page) => {
                const known = pageTexts.texts.get(page.id)
                return known && isCurrentText(known, page.strokes) ? known.text.text : null
              })}
              pageColor={pageColor}
              name={name}
            />
          )}
          {noteId !== null && (
            <DeleteNote
              id={noteId}
              name={name}
              label={t`Delete note`}
              className="inline-flex size-10 items-center justify-center rounded-full text-muted transition hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300"
              onDeleted={onDeleted}
            >
              <Trash2 className="size-[18px]" aria-hidden />
            </DeleteNote>
          )}
        </div>
      </div>
    </>
  )
}

/** Stacked page slots for the full note and side panel, followed by the Add page button and page limit note. */
function NotePageList({
  pages,
  panel,
  noteId,
  selecting,
  aiProvider,
  ink,
  pageTexts,
  atPageLimit,
  canvasOf,
  onTemplate,
  onMovePage,
  onDeletePage,
  onAddPage,
  onReload,
}: {
  pages: readonly EditorPage[]
  panel: boolean
  noteId: string | null
  selecting: boolean
  aiProvider?: AiProvider
  ink: ReturnType<typeof useInkSelection>
  pageTexts: ReturnType<typeof usePageTexts>
  atPageLimit: boolean
  canvasOf: (page: EditorPage) => ComponentProps<typeof PageSlot>['canvas']
  onTemplate: (pageId: string, template: PageTemplate) => void
  onMovePage: (pageId: string, by: -1 | 1) => void
  onDeletePage: (pageId: string) => void
  onAddPage: () => void
  onReload: () => void
}) {
  const { t } = useLingui()
  const limitId = useId()
  const total = pages.length
  return (
    <>
      <div className="flex flex-col gap-8">
        {pages.map((page, index) => {
          const number = index + 1
          /**
           * A page's text shows on the note's own page, where AI is offered, not beside the reader. A stored page with
           * ink and none offers to type it, and one with no ink still says its text was removed.
           */
          const hasText = pageTexts.texts.has(page.id) || pageTexts.drafts.has(page.id)
          const showsText =
            !panel && noteId !== null && (hasText || page.strokes.length > 0 || pageTexts.said.has(page.id))
          return (
            <PageSlot
              key={page.id}
              id={page.id}
              number={number}
              total={total}
              nearAtFirst={index === 0}
              layout={panel ? 'panel' : 'page'}
              hasText={hasText}
              text={
                showsText && (
                  <PageTextPanel
                    number={number}
                    page={page}
                    texts={pageTexts}
                    provider={aiProvider ?? 'anthropic'}
                    onReload={onReload}
                  />
                )
              }
              notice={ink.noRoom === page.id && <NoRoomNotice number={number} />}
              actions={
                <>
                  <PageInkButtons
                    selecting={selecting}
                    hasClipboard={ink.clipboard.length > 0}
                    hasStrokes={page.strokes.length > 0}
                    number={number}
                    onPaste={() => ink.paste(page.id)}
                    onSelectAll={() => ink.select(page.id, page.strokes)}
                  />
                  <PageMenu
                    number={number}
                    total={total}
                    inked={page.strokes.length > 0}
                    template={page.template}
                    onTemplate={(template) => onTemplate(page.id, template)}
                    onMove={(by) => onMovePage(page.id, by)}
                    onDelete={() => onDeletePage(page.id)}
                  />
                </>
              }
              canvas={canvasOf(page)}
            />
          )
        })}
      </div>
      <div className="mt-8 flex flex-col items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={onAddPage}
          disabled={atPageLimit}
          aria-describedby={atPageLimit ? limitId : undefined}
          data-testid="note-add-page"
        >
          <Plus className="size-[18px]" aria-hidden />
          {t`Add page`}
        </Button>
        {atPageLimit && (
          <p id={limitId} className="text-[13.5px] text-muted" data-testid="note-page-limit">
            <Trans>A note holds up to {MAX_PAGES_PER_NOTE} pages. Start a new note to keep writing.</Trans>
          </p>
        )}
      </div>
    </>
  )
}

/**
 * Owns the page-level history mutations (drawing strokes, adding/templating/moving/deleting pages, undo/redo) and
 * scrolls or focuses the affected page once rendered.
 */
function usePageActions({
  historyRef,
  ink,
  atPageLimit,
  inText,
}: {
  historyRef: RefObject<History>
  ink: ReturnType<typeof useInkSelection>
  atPageLimit: boolean
  inText: boolean
}) {
  const [shown, setShown] = useState<Shown | null>(null)
  useEffect(() => {
    if (shown) showPage(shown)
  }, [shown])

  const onStrokes = (pageId: string, ended: Stroke[]) => {
    ink.noteActivePage(pageId)
    ink.change((current) => addStrokes(current, pageId, ended))
  }

  const onAddPage = () => {
    if (atPageLimit) return
    const pageId = newSessionId()
    ink.change((current) => addPage(current, pageId))
    setShown({ pageId, always: true })
  }

  const onTemplate = (pageId: string, template: PageTemplate) =>
    ink.change((current) => setTemplate(current, pageId, template))

  const onMovePage = (pageId: string, by: -1 | 1) => {
    ink.change((current) => movePage(current, pageId, by))
    setShown({ pageId, always: false, focus: by < 0 ? 'up' : 'down' })
  }

  /** Deletes a page, and moves focus to the page that takes its place, or the one before when it was the last. */
  const onDeletePage = (pageId: string) => {
    const { pages } = historyRef.current
    const index = pages.findIndex((page) => page.id === pageId)
    const next = pages[index + 1] ?? pages[index - 1]
    if (ink.selection?.pageId === pageId) ink.clearSelection()
    ink.change((current) => removePage(current, pageId))
    if (next) setShown({ pageId: next.id, always: false, focus: 'page' })
  }

  /** Undoes or redoes, and scrolls the page it changed into view when it is off screen. */
  const step = (move: (current: History) => History, pageId: string | null) => {
    ink.clearSelection()
    ink.change(move)
    if (pageId !== null && !inText) setShown({ pageId, always: false })
  }

  const focusPage = (pageId: string) => setShown({ pageId, always: true, focus: 'page' })

  return { onStrokes, onAddPage, onTemplate, onMovePage, onDeletePage, step, focusPage }
}

interface PageCanvasContext {
  hidden: ReadonlySet<Stroke>
  ink: ReturnType<typeof useInkSelection>
  pageColor: ReturnType<typeof resolvePageColor>
  tools: ToolState
  onStrokes: (pageId: string, ended: Stroke[]) => void
  onErase: (pageId: string, path: number[] | null) => void
  onEraseDropped: () => void
}

/** Builds a page's canvas props: its visible ink, active selection (reusing `NO_INK` when unselected), and callbacks. */
function buildPageCanvasProps(
  page: EditorPage,
  { hidden, ink, pageColor, tools, onStrokes, onErase, onEraseDropped }: PageCanvasContext,
): ComponentProps<typeof PageSlot>['canvas'] {
  const visibleStrokes = hidden.size === 0 ? page.strokes : page.strokes.filter((stroke) => !hidden.has(stroke))
  const activeSelection = ink.selection
  const chosen =
    activeSelection?.pageId === page.id
      ? visibleStrokes.filter((stroke) => activeSelection.strokes.has(stroke))
      : NO_INK
  return {
    strokes: visibleStrokes,
    template: page.template,
    pageColor,
    mode: modeOf(tools),
    room: pageRoom(page.strokes),
    selected: chosen,
    onStrokes: (ended) => onStrokes(page.id, ended),
    onErase: (path) => onErase(page.id, path),
    onEraseDropped,
    onSelect: (indices) =>
      ink.select(
        page.id,
        [...indices].map((i) => visibleStrokes[i] as Stroke),
      ),
    onMove: ink.moveSelection,
    onResize: (factor) => ink.scaleSelection(factor, 'topLeft'),
    overlay:
      chosen.length > 0 && activeSelection
        ? (view) => (
            <SelectionBox
              key={page.id}
              strokes={chosen}
              view={view}
              pageColor={pageColor}
              focusKey={activeSelection.made}
              focused={ink.focusedSelection}
              actions={ink.selectionActions}
            />
          )
        : undefined,
  }
}

/**
 * The note editor: up to 50 A4 pages, one under the other, each ruled with the template its menu chooses and drawn on
 * with a pen or a mouse. Each page zooms from 100% to 400% inside its own frame, with two fingers, the wheel or its
 * zoom buttons, while the toolbar and the column stay put; zoom is a view, never saved. With the Select tool, a lasso
 * selects strokes on one page, which can then be moved, resized, recoloured, duplicated, copied or deleted, each as one
 * change Undo takes back; copied ink pastes onto any page of any note open in the tab, at the place it came from,
 * unless the page hasn't room for it. Each change saves itself a second later, sending only the pages that changed. A
 * new note (`note` null) is stored with its first change, a stroke, a template or an added page, and `onCreated` gets
 * its id for the address.
 */
export function NoteEditor({
  note,
  attach = null,
  layout = 'page',
  pageColor: pageColorChoice,
  aiProvider,
  onCreated,
  onReload,
  onDeleted,
  onDetached,
  onSettled,
  strip,
  handle,
}: {
  note: EditorNote | null
  /** Where a new note is to be attached; it is stored attached, with its first change. */
  attach?: NoteAttachment | null
  /**
   * `page`, the note's own page; `panel`, beside the reader, where the panel names the note and links back, the page
   * colour is left to the full page, and turning the reader's page never asks to leave: the note stays open across it;
   * `strip`, in the book's text, where the first page alone is written on, cropped to the ink and some room below it,
   * and a new note opens on a blank page.
   */
  layout?: 'page' | 'panel' | 'strip'
  pageColor: PageColorChoice
  /** Whose model reads the note's handwriting, when the note's own page offers it; the panel never does. */
  aiProvider?: AiProvider
  onCreated: (id: string) => void
  /** Opens the note afresh, after a save found it changed elsewhere. */
  onReload: (id: string) => void
  /** After the note is deleted; the notes list by default. */
  onDeleted?: () => void
  /** After the note is detached from its book. */
  onDetached?: () => void
  /** After the editor closed with changes made, once their last save is through or has failed. */
  onSettled?: () => void
  /** What the `strip` layout needs of the reader. */
  strip?: StripOptions
  handle?: Ref<NoteEditorHandle>
}) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  const inText = layout === 'strip'
  const panel = layout === 'panel'
  /** What a new note's page is ruled with until a template is chosen: nothing in a book's text. */
  const newTemplate = useRef<PageTemplate>(inText ? 'blank' : DEFAULT_TEMPLATE)
  const [history, setHistory] = useState<History>(() => startHistory(openingPages(note, newTemplate.current)))
  const [tools, setTools] = useState<ToolState>(INITIAL_TOOLS)
  const [colorChoice, setColorChoice] = useState(pageColorChoice)
  const pageColor = resolvePageColor(colorChoice, useSiteDark())
  const [noteId, setNoteId] = useState(note?.id ?? null)
  const [title, setTitle] = useState(note?.title ?? null)
  const [createdAt, setCreatedAt] = useState(note?.createdAt ?? null)
  const [link, setLink] = useState(note?.link ?? null)
  const navigate = useNavigate()

  /**
   * The latest history, kept here as each change is made rather than at the next render, so a save that starts before
   * React renders (as when the page is hidden at once) sends the change.
   */
  const historyRef = useRef(history)
  const autosave = useNoteAutosave({
    note,
    initialPages: history.pages,
    historyRef,
    newTemplate,
    title,
    attach,
    onNoteCreated: (newId) => {
      setNoteId(newId)
      setCreatedAt(new Date().toISOString())
      onCreated(newId)
    },
    onSettled,
  })

  const commitHistory = (next: (current: History) => History) => {
    const changed = next(historyRef.current)
    /** Nothing changed, as when the template chosen is the one the page has, so there is nothing to save. */
    if (changed === historyRef.current) return
    historyRef.current = changed
    setHistory(changed)
    autosave.notifyChanged()
  }

  const ink = useInkSelection({ historyRef, commitHistory, status: autosave.status })

  const { hidden, onErase, onEraseDropped } = useEraseDrag({
    historyRef,
    onActivePage: ink.noteActivePage,
    onCommitErase: (pageId, touched) =>
      ink.change((current) => eraseStrokes(current, pageId, placesOf(strokesOn(current.pages, pageId), touched))),
  })

  const atPageLimit = history.pages.length >= MAX_PAGES_PER_NOTE
  const { onStrokes, onAddPage, onTemplate, onMovePage, onDeletePage, step, focusPage } = usePageActions({
    historyRef,
    ink,
    atPageLimit,
    inText,
  })

  const pageTexts = usePageTexts({
    note,
    noteId,
    pages: history.pages,
    latestPages: () => historyRef.current.pages,
    latestRevision: () => autosave.savedRef.current.revision,
    whenSaved: autosave.whenSaved,
  })

  /** Leaving after a conflict (to reload) or a delete mustn't ask about changes, which can't be saved anyway. */
  const leaving = useRef(false)
  const unsaved = () => (autosave.hasUnsaved() || pageTexts.unsaved()) && !leaving.current
  useNoteLeaveGuard({ panel, strip, unsaved, hasSaveFailed: autosave.hasSaveFailed, leaving })

  useImperativeHandle(handle, () => ({
    settle: autosave.settle,
    page: () => {
      const [first] = historyRef.current.pages
      return first ? notePageOf(first.strokes, first.template) : EMPTY_PAGE
    },
    discard: () => {
      leaving.current = true
      autosave.discard()
    },
  }))

  /** Choosing another tool clears the selection. */
  const chooseTools = (next: ToolState) => {
    if (next.tool !== tools.tool) ink.clearSelection()
    setTools(next)
  }

  const onEditorKey = (event: KeyboardEvent<HTMLElement>) => handleEditorKey(event, { tool: tools.tool, ink })

  const reload = () => {
    const { id } = autosave.savedRef.current
    if (id === null) return
    if (
      pageTexts.unsaved() &&
      !window.confirm(t`The text you typed for a page isn’t saved, and reloading the note loses it. Reload anyway?`)
    )
      return
    leaving.current = true
    onReload(id)
  }

  const rename = async (next: string | null): Promise<boolean> => {
    const { id } = autosave.savedRef.current
    if (id !== null) {
      const renamed = await renameNote(id, next)
      if (!renamed.ok) return false
    }
    setTitle(next)
    return true
  }

  const deleted = () => {
    leaving.current = true
    autosave.dispose()
    if (onDeleted) onDeleted()
    else void navigate({ to: '/account/notes' })
  }

  const detached = () => {
    setLink(null)
    onDetached?.()
  }

  const chooseColor = (choice: PageColorChoice) => {
    setColorChoice(choice)
    void setNotesPageColor(choice)
  }

  const name = title ?? (createdAt === null ? t`New note` : noteName({ title: null, createdAt }, locale))
  const statusText = STATUS_TEXT[autosave.status]
  const Frame = panel ? PanelFrame : PageFrame
  const selecting = tools.tool === 'select'
  const drawingTools = {
    tools,
    pageColor,
    onTools: chooseTools,
    history: {
      canUndo: canUndo(history),
      canRedo: canRedo(history),
      onUndo: () => step(undo, undoPageId(history)),
      onRedo: () => step(redo, redoPageId(history)),
    },
  }

  const notices = (
    <SaveNotices
      status={autosave.status}
      stopped={autosave.stopped}
      noteId={noteId}
      attach={attach}
      linkedTo={autosave.linkedTo}
      locale={locale}
      onReload={reload}
    />
  )

  /** A page's canvas: its ink, what is selected of it, and what drawing on it does. */
  const canvasOf = (page: EditorPage) =>
    buildPageCanvasProps(page, { hidden, ink, pageColor, tools, onStrokes, onErase, onEraseDropped })

  if (strip) {
    const [first] = history.pages
    return first ? (
      <StripFrame
        page={first}
        canvas={canvasOf(first)}
        toolbar={<Toolbar {...drawingTools} />}
        notices={notices}
        notice={ink.noRoom === first.id && <NoRoomNotice number={1} />}
        noteId={noteId}
        status={statusText && t(statusText)}
        copied={ink.copied}
        strip={strip}
        onKeyDown={onEditorKey}
      >
        <PageInkButtons
          selecting={selecting}
          hasClipboard={ink.clipboard.length > 0}
          hasStrokes={first.strokes.length > 0}
          number={1}
          onPaste={() => ink.paste(first.id)}
          onSelectAll={() => ink.select(first.id, first.strokes)}
        />
      </StripFrame>
    ) : null
  }
  return (
    <Frame onKeyDown={onEditorKey}>
      <NoteEditorHeader
        panel={panel}
        name={name}
        title={title}
        noteId={noteId}
        statusText={statusText}
        copied={ink.copied}
        aiProvider={aiProvider}
        pages={history.pages}
        pageTexts={pageTexts}
        link={link}
        pageColor={pageColor}
        whenSaved={autosave.whenSaved}
        onRename={rename}
        onShowPage={focusPage}
        onDeleted={deleted}
      />
      {link ? (
        <NoteLinkLine link={link} onDetached={detached} />
      ) : (
        attach && <NewNoteLinkLine bookTitle={attach.bookTitle} made={noteId !== null} />
      )}
      {notices}
      <div
        className={cn('sticky z-10 my-4', panel ? 'top-0' : 'top-[calc(var(--site-nav-h,0px)+8px)]')}
        data-note-toolbar
      >
        <Toolbar {...drawingTools}>
          {!panel && (
            <>
              <Divider />
              <PageColorPicker choice={colorChoice} onChoose={chooseColor} />
            </>
          )}
        </Toolbar>
      </div>
      <NotePageList
        pages={history.pages}
        panel={panel}
        noteId={noteId}
        selecting={selecting}
        aiProvider={aiProvider}
        ink={ink}
        pageTexts={pageTexts}
        atPageLimit={atPageLimit}
        canvasOf={canvasOf}
        onTemplate={onTemplate}
        onMovePage={onMovePage}
        onDeletePage={onDeletePage}
        onAddPage={onAddPage}
        onReload={reload}
      />
    </Frame>
  )
}

interface FrameProps {
  children: ReactNode
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
}

/** The note's own page: the main content, centred, clear of the player at the bottom. */
function PageFrame({ children, onKeyDown }: FrameProps) {
  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[960px] px-3 pt-6 md:px-6 md:pt-10"
      style={{ paddingBottom: 'calc(96px + var(--player-h))' }}
      onKeyDown={onKeyDown}
    >
      {children}
    </main>
  )
}

/** The note beside the reader: it fills the panel and scrolls in it, under the panel's own header. */
function PanelFrame({ children, onKeyDown }: FrameProps) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keys from the controls inside bubble here; the panel takes none of its own
    <div className="h-full overflow-y-auto px-3 pt-3 pb-8" data-note-scroller onKeyDown={onKeyDown}>
      {children}
    </div>
  )
}

/**
 * The note in the book's text: the drawing tools, the top of its first page, with room below the ink to go on, and a
 * row with the save status and what the reader adds. The paper grows as a stroke ends, never during one, and never
 * shrinks while it is open, so the text below moves as little as it can. At the end of the page it says where more
 * pages are.
 */
function StripFrame({
  page,
  canvas,
  toolbar,
  notices,
  notice,
  noteId,
  status,
  copied,
  strip,
  onKeyDown,
  children,
}: FrameProps & {
  page: EditorPage
  canvas: ComponentProps<typeof PageSlot>['canvas']
  toolbar: ReactNode
  /** Why the changes aren't saved. */
  notices: ReactNode
  /** Something about the page, such as a paste it has no room for. */
  notice: ReactNode
  /** The note's id, once it is stored. */
  noteId: string | null
  status: ReactNode
  copied: string
  strip: StripOptions
}) {
  const { t } = useLingui()
  const { strokes, template } = page
  const wanted = useMemo(() => openStripHeight(notePageOf(strokes, template)), [strokes, template])
  const [height, setHeight] = useState(wanted)
  if (wanted > height) setHeight(wanted)
  const onGrown = useEffectEvent(strip.onGrown)
  // biome-ignore lint/correctness/useExhaustiveDependencies: called once the paper is laid out at each new height
  useLayoutEffect(() => onGrown(), [height])
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keys from the controls inside bubble here; the strip takes none of its own
    <div className="flex flex-col gap-2 p-2" onKeyDown={onKeyDown}>
      {notices}
      {toolbar}
      <section data-page-id={page.id} aria-label={t`Paper`} tabIndex={-1} className="outline-none">
        {canvas.room !== undefined && isFull(canvas.room) && (
          <Notice kind="warning" data-testid="note-full">
            <Trans>This page is full. Erase something, or open the note to add a page.</Trans>
          </Notice>
        )}
        {notice}
        <div className="ink-strip-page" style={paperStyle(height)}>
          <PageCanvas {...canvas} shownHeight={height} fingers={strip.fingers} onPen={strip.onPen} />
        </div>
        {height >= PAGE_HEIGHT && (
          <p className="mt-2 text-[13.5px] text-muted" data-testid="ink-strip-end">
            <Trans>This is the end of the page.</Trans>{' '}
            {noteId !== null && (
              <Link
                to="/account/notes/$id"
                params={{ id: noteId }}
                onClick={(event) => {
                  if (!isPlainClick(event)) return
                  event.preventDefault()
                  strip.onOpenNote()
                }}
                className="font-medium text-accent underline underline-offset-2"
              >
                {t`Open the note to add pages`}
              </Link>
            )}
          </p>
        )}
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <p
          role="status"
          aria-label={t`Save status`}
          className="mr-auto px-1 text-[13.5px] text-muted"
          data-testid="note-save-status"
        >
          {status}
        </p>
        <p role="status" className="sr-only" data-testid="note-copied">
          {copied}
        </p>
        {children}
        {strip.controls}
      </div>
    </div>
  )
}
