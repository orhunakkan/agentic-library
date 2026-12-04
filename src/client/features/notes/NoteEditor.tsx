import { Link, useBlocker, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { newSessionId } from '~/client/features/reading-stats/tracker'
import type { EditorNote } from '~/shared/notes/contract'
import type { NotePage, Stroke } from '~/shared/notes/format'
import {
  MAX_NOTE_PAGES_PER_USER,
  MAX_NOTES_PER_USER,
  MAX_POINTS_PER_PAGE,
  MAX_STROKES_PER_PAGE,
} from '~/shared/notes/limits'
import { type PageColorChoice, resolvePageColor } from '~/shared/notes/palette'
import { Autosave, type SaveResult, type SaveStatus } from './autosave'
import { ERASER_RADIUS, strokesHitBy } from './canvas/eraser'
import { DeleteNote } from './DeleteNote'
import { addStrokes, canRedo, canUndo, eraseStrokes, type History, redo, startHistory, undo } from './history'
import { NoteTitle } from './NoteTitle'
import { noteName } from './note-dates'
import type { NoteProblem } from './notes-client'
import { createNote, readNote, renameNote, saveNotePage, setNotesPageColor } from './notes-client'
import { PageCanvas } from './PageCanvas'
import { isFull, pageRoom } from './room'
import { Divider, PageColorPicker, Toolbar } from './Toolbar'
import { INITIAL_TOOLS, inkOf, type ToolState } from './tools'
import { useSiteDark } from './use-site-dark'

const NOTHING_ERASED: ReadonlySet<Stroke> = new Set()

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  retrying: 'Couldn’t save, retrying',
  conflict: 'Not saved',
  stopped: 'Not saved',
}

const count = (n: number) => n.toLocaleString('en-GB')

/** Why saving stopped, for a refusal a retry can't fix. A conflict has its own notice, with its reload offer. */
const STOPPED_TEXT: Record<Exclude<NoteProblem, 'conflict'>, string> = {
  quota: `You already have ${count(MAX_NOTES_PER_USER)} notes, the most one account can keep, so this one wasn’t saved. Delete a note you no longer need, then start this one again.`,
  page_quota: `Your notes already hold ${count(MAX_NOTE_PAGES_PER_USER)} pages, the most one account can keep, so this change wasn’t saved. Delete pages or notes you no longer need, then reload this one.`,
  too_large: 'This note is larger than a note may be, so its latest changes weren’t saved.',
  invalid: 'This note couldn’t be saved: the page wasn’t understood. Reload it to go on from its last saved version.',
  not_found: 'This note was deleted, perhaps in another tab, so it can’t be saved.',
  signed_out: 'You were signed out, so this note can’t be saved. Sign in again in another tab, then reload this one.',
  limited: 'This note can’t be saved right now. Try again in a minute.',
  offline: 'This note can’t be saved without a connection.',
  failed: 'This note couldn’t be saved. Try again in a few minutes.',
}

const PAGE_FULL_TEXT = `This page is full: a note holds up to ${count(MAX_STROKES_PER_PAGE)} strokes and ${count(MAX_POINTS_PER_PAGE)} points. Erase something to keep drawing, or start a new note.`

const LEAVE_QUESTION = 'This note has changes that aren’t saved yet. Leave anyway?'

/** Where in `strokes` each of `touched` still is; one an undo or redo took away meanwhile has no place. */
function placesOf(strokes: readonly Stroke[], touched: ReadonlySet<Stroke>): Set<number> {
  const places = new Set<number>()
  strokes.forEach((stroke, index) => {
    if (touched.has(stroke)) places.add(index)
  })
  return places
}

/** Whether two pages hold the same strokes, in the same order, with the same ink and points. */
function samePage(a: NotePage, b: NotePage): boolean {
  return (
    a.strokes.length === b.strokes.length &&
    a.strokes.every((stroke, i) => {
      const other = b.strokes[i] as Stroke
      return (
        stroke.tool === other.tool &&
        stroke.color === other.color &&
        stroke.width === other.width &&
        stroke.points.length === other.points.length &&
        stroke.points.every((value, j) => value === other.points[j])
      )
    })
  )
}

/**
 * The revision a note is at if the save whose answer was lost went through: the stored page with that id is the one it
 * sent, one revision on. Anything else is a save from elsewhere, a real conflict, and answers null; a note that
 * couldn't be read answers `'unread'`, to try again.
 */
async function storedSince(
  id: string,
  revision: number,
  pageId: string,
  sent: NotePage,
): Promise<number | null | 'unread'> {
  const stored = await readNote(id)
  if (!stored.ok) return 'unread'
  if (stored.value.revision !== revision + 1) return null
  const page = stored.value.pages.find((entry) => entry.id === pageId)
  return page && samePage(page.page, sent) ? stored.value.revision : null
}

/**
 * The note editor: an A4 page with a square grid, drawn on with a pen or a mouse. Each change saves itself a second
 * later. A new note (`note` null) is stored with its first stroke, and `onCreated` gets its id for the address.
 */
export function NoteEditor({
  note,
  pageColor: pageColorChoice,
  onCreated,
  onReload,
}: {
  note: EditorNote | null
  pageColor: PageColorChoice
  onCreated: (id: string) => void
  /** Opens the note afresh, after a save found it changed elsewhere. */
  onReload: (id: string) => void
}) {
  const [history, setHistory] = useState<History>(() => startHistory(note?.pages[0]?.page.strokes ?? []))
  const [tools, setTools] = useState<ToolState>(INITIAL_TOOLS)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [stopped, setStopped] = useState<NoteProblem | null>(null)
  /**
   * The strokes the eraser has touched in the drag under way, hidden at once and taken off when the drag ends. They are
   * kept as strokes, not places in the list, as an undo or redo during the drag moves the others about.
   */
  const erasing = useRef<ReadonlySet<Stroke>>(NOTHING_ERASED)
  const [hidden, setHidden] = useState<ReadonlySet<Stroke>>(NOTHING_ERASED)
  const [colorChoice, setColorChoice] = useState(pageColorChoice)
  const pageColor = resolvePageColor(colorChoice, useSiteDark())
  const [noteId, setNoteId] = useState(note?.id ?? null)
  const [title, setTitle] = useState(note?.title ?? null)
  const [createdAt, setCreatedAt] = useState(note?.createdAt ?? null)
  const navigate = useNavigate()

  /** What a save reads: the latest strokes, and the note's id and revision as the server last answered them. */
  const strokesRef = useRef(history.strokes)
  strokesRef.current = history.strokes
  const savedRef = useRef({ id: note?.id ?? null, revision: note?.revision ?? 0 })
  /** The id of the page shown, chosen here for a new note's page. */
  const pageIdRef = useRef(note?.pages[0]?.id ?? newSessionId())
  /** The id the note will have, chosen here so that a create sent again after a lost answer finds the same note. */
  const newIdRef = useRef(note === null ? newSessionId() : null)
  /** A title given before the first stroke goes with the note when it is made. */
  const titleRef = useRef(title)
  titleRef.current = title
  const onCreatedRef = useRef(onCreated)
  onCreatedRef.current = onCreated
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
  /** A page whose save got no answer, and the revision it was sent on: it may have been stored all the same. */
  const unanswered = useRef<{ page: NotePage; revision: number } | null>(null)
  useEffect(() => {
    const autosave = new Autosave({
      onStatus: (next) => {
        setStatus(next)
        if (next === 'stopped') setStopped(autosave.problem)
      },
      save: async (): Promise<SaveResult> => {
        if (underWay.current) await underWay.current
        const saving = savePage()
        const settled = saving
          .catch(() => undefined)
          .then(() => {
            if (underWay.current === settled) underWay.current = null
          })
        underWay.current = settled
        return saving
      },
    })
    async function savePage(): Promise<SaveResult> {
      const page: NotePage = { version: 1, strokes: [...strokesRef.current] }
      const { id, revision } = savedRef.current
      const pageId = pageIdRef.current
      if (id === null) {
        if (page.strokes.length === 0) return { ok: true }
        const newId = newIdRef.current as string
        const sentTitle = titleRef.current
        const body = { id: newId, pages: [{ id: pageId, page }], ...(sentTitle === null ? {} : { title: sentTitle }) }
        const created = await createNote(body)
        if (!created.ok) return created
        /** A title given while the note was being made went with neither the create nor a rename, so it goes now. */
        if (titleRef.current !== sentTitle) void renameNote(newId, titleRef.current)
        savedRef.current = { id: newId, revision: created.value.revision }
        setNoteId(newId)
        setCreatedAt(new Date().toISOString())
        onCreatedRef.current(newId)
        if (!created.value.existed) return { ok: true }
        /** A create sent before went through: the page drawn since is saved over what it stored. */
        const saved = await saveNotePage(newId, pageId, page, created.value.revision)
        if (!saved.ok) return saved
        savedRef.current = { id: newId, revision: saved.value.revision }
        return { ok: true }
      }
      let saved = await saveNotePage(id, pageId, page, revision)
      if (!saved.ok && saved.problem === 'conflict' && unanswered.current?.revision === revision) {
        const stored = await storedSince(id, revision, pageId, unanswered.current.page)
        if (stored === 'unread') return { ok: false, problem: 'offline' }
        if (stored !== null) saved = await saveNotePage(id, pageId, page, stored)
      }
      if (!saved.ok) {
        if (saved.problem === 'offline' || saved.problem === 'failed') unanswered.current = { page, revision }
        return saved
      }
      unanswered.current = null
      savedRef.current = { id, revision: saved.value.revision }
      return { ok: true }
    }
    autosaveRef.current = autosave
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden') autosave.flush()
    }
    document.addEventListener('visibilitychange', saveWhenHidden)
    return () => {
      document.removeEventListener('visibilitychange', saveWhenHidden)
      autosave.flush()
      autosave.dispose()
      autosaveRef.current = null
    }
  }, [])

  /**
   * Leaving after a conflict (to reload) or a delete mustn't ask about changes, which can't be saved anyway.
   */
  const leaving = useRef(false)
  const unsaved = () => (autosaveRef.current?.unsaved ?? false) && !leaving.current
  useBlocker({ shouldBlockFn: () => unsaved() && !window.confirm(LEAVE_QUESTION), enableBeforeUnload: unsaved })

  const change = (next: (current: History) => History) => {
    setHistory(next)
    autosaveRef.current?.changed()
  }

  const onStrokes = (ended: Stroke[]) => change((current) => addStrokes(current, ended))

  const onErase = (path: number[] | null) => {
    if (path === null) {
      const touched = erasing.current
      erasing.current = NOTHING_ERASED
      setHidden(NOTHING_ERASED)
      if (touched.size > 0) change((current) => eraseStrokes(current, placesOf(current.strokes, touched)))
      return
    }
    const hit = [...strokesHitBy(history.strokes, path, ERASER_RADIUS)].map((index) => history.strokes[index] as Stroke)
    const fresh = hit.filter((stroke) => !erasing.current.has(stroke))
    if (fresh.length === 0) return
    erasing.current = new Set([...erasing.current, ...fresh])
    setHidden(erasing.current)
  }

  const reload = () => {
    const { id } = savedRef.current
    if (id === null) return
    leaving.current = true
    onReload(id)
  }

  const rename = async (next: string | null): Promise<boolean> => {
    const { id } = savedRef.current
    if (id !== null) {
      const renamed = await renameNote(id, next)
      if (!renamed.ok) return false
    }
    setTitle(next)
    return true
  }

  const deleted = () => {
    leaving.current = true
    autosaveRef.current?.dispose()
    void navigate({ to: '/account/notes' })
  }

  const chooseColor = (choice: PageColorChoice) => {
    setColorChoice(choice)
    void setNotesPageColor(choice)
  }

  const name = title ?? (createdAt === null ? 'New note' : noteName({ title: null, createdAt }))

  const room = pageRoom(history.strokes)
  const strokes = hidden.size === 0 ? history.strokes : history.strokes.filter((stroke) => !hidden.has(stroke))
  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[960px] px-3 pt-6 md:px-6 md:pt-10"
      style={{ paddingBottom: 'calc(96px + var(--player-h))' }}
    >
      <Link
        to="/account/notes"
        className="mb-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-muted transition hover:text-ink"
        data-testid="note-back"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Notes
      </Link>
      <div className="mb-4 flex items-center justify-between gap-3">
        <NoteTitle name={name} title={title} onRename={rename} />
        <div className="flex shrink-0 items-center gap-2">
          <p role="status" aria-label="Save status" className="text-[13.5px] text-muted" data-testid="note-save-status">
            {STATUS_TEXT[status]}
          </p>
          {noteId !== null && (
            <DeleteNote
              id={noteId}
              name={name}
              label="Delete note"
              className="inline-flex size-10 items-center justify-center rounded-full text-muted transition hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300"
              onDeleted={deleted}
            >
              <Trash2 className="size-[18px]" aria-hidden />
            </DeleteNote>
          )}
        </div>
      </div>
      {status === 'conflict' && (
        <Notice kind="error" data-testid="note-conflict">
          This note was changed in another tab or on another device, so the changes here weren’t saved over it.{' '}
          <Button type="button" variant="secondary" className="mt-2 h-10" onClick={reload} data-testid="note-reload">
            Reload the note
          </Button>
        </Notice>
      )}
      {status === 'stopped' && stopped !== null && stopped !== 'conflict' && (
        <Notice kind="error" data-testid="note-not-saved">
          {STOPPED_TEXT[stopped]}
        </Notice>
      )}
      {isFull(room) && (
        <Notice kind="warning" data-testid="note-full">
          {PAGE_FULL_TEXT}
        </Notice>
      )}
      <div className="sticky top-[calc(var(--site-nav-h,0px)+8px)] z-10 my-4">
        <Toolbar
          tools={tools}
          pageColor={pageColor}
          onTools={setTools}
          history={{
            canUndo: canUndo(history),
            canRedo: canRedo(history),
            onUndo: () => change(undo),
            onRedo: () => change(redo),
          }}
        >
          <Divider />
          <PageColorPicker choice={colorChoice} onChoose={chooseColor} />
        </Toolbar>
      </div>
      <PageCanvas
        strokes={strokes}
        pageColor={pageColor}
        ink={inkOf(tools)}
        room={room}
        onStrokes={onStrokes}
        onErase={onErase}
      />
    </main>
  )
}
