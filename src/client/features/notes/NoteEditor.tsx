import { useBlocker } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import type { EditorNote } from '~/shared/notes/contract'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { type PageColorChoice, resolvePageColor } from '~/shared/notes/palette'
import { Autosave, type SaveResult, type SaveStatus } from './autosave'
import { ERASER_RADIUS, strokesHitBy } from './canvas/eraser'
import { addStrokes, canRedo, canUndo, eraseStrokes, type History, redo, startHistory, undo } from './history'
import { createNote, saveNotePage } from './notes-client'
import { PageCanvas } from './PageCanvas'
import { Toolbar } from './Toolbar'
import { INITIAL_TOOLS, inkOf, type ToolState } from './tools'
import { useSiteDark } from './use-site-dark'

const NOTHING_ERASED: ReadonlySet<number> = new Set()

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  retrying: 'Couldn’t save, retrying',
  conflict: 'Not saved',
  stopped: 'Not saved',
}

const LEAVE_QUESTION = 'This note has changes that aren’t saved yet. Leave anyway?'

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
  const [history, setHistory] = useState<History>(() => startHistory(note?.page.strokes ?? []))
  const [tools, setTools] = useState<ToolState>(INITIAL_TOOLS)
  const [status, setStatus] = useState<SaveStatus>('idle')
  /** The strokes the eraser has touched in the drag under way, hidden at once and taken off when the drag ends. */
  const erasing = useRef<ReadonlySet<number>>(NOTHING_ERASED)
  const [hidden, setHidden] = useState<ReadonlySet<number>>(NOTHING_ERASED)
  const pageColor = resolvePageColor(pageColorChoice, useSiteDark())

  /** What a save reads: the latest strokes, and the note's id and revision as the server last answered them. */
  const strokesRef = useRef(history.strokes)
  strokesRef.current = history.strokes
  const savedRef = useRef({ id: note?.id ?? null, revision: note?.revision ?? 0 })
  const onCreatedRef = useRef(onCreated)
  onCreatedRef.current = onCreated
  /**
   * The scheduler is made in the effect, not kept from the first render: React may run an effect's cleanup and then the
   * effect again while keeping the component's state, as when it hides and shows it, and a disposed one never saves.
   */
  const autosaveRef = useRef<Autosave | null>(null)
  useEffect(() => {
    const autosave = new Autosave({
      onStatus: setStatus,
      save: async (): Promise<SaveResult> => {
        const page: NotePage = { version: 1, strokes: [...strokesRef.current] }
        const { id, revision } = savedRef.current
        if (id === null) {
          if (page.strokes.length === 0) return { ok: true }
          const created = await createNote({ page })
          if (!created.ok) return created
          savedRef.current = created.value
          onCreatedRef.current(created.value.id)
          return { ok: true }
        }
        const saved = await saveNotePage(id, page, revision)
        if (!saved.ok) return saved
        savedRef.current = { id, revision: saved.value.revision }
        return { ok: true }
      },
    })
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

  /** After a conflict the reader is offered a reload, which mustn't ask again about changes that can't be saved. */
  const reloading = useRef(false)
  const unsaved = () => (autosaveRef.current?.unsaved ?? false) && !reloading.current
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
      if (touched.size > 0) change((current) => eraseStrokes(current, touched))
      return
    }
    const hit = strokesHitBy(history.strokes, path, ERASER_RADIUS)
    const fresh = [...hit].filter((index) => !erasing.current.has(index))
    if (fresh.length === 0) return
    erasing.current = new Set([...erasing.current, ...fresh])
    setHidden(erasing.current)
  }

  const reload = () => {
    const { id } = savedRef.current
    if (id === null) return
    reloading.current = true
    onReload(id)
  }

  const strokes = hidden.size === 0 ? history.strokes : history.strokes.filter((_, index) => !hidden.has(index))
  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[960px] px-3 pt-6 md:px-6 md:pt-10"
      style={{ paddingBottom: 'calc(96px + var(--player-h))' }}
    >
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h1 className="font-display text-[24px] font-bold tracking-[-0.02em] text-ink" data-testid="note-title">
          {note?.title ?? 'New note'}
        </h1>
        <p role="status" aria-label="Save status" className="text-[13.5px] text-muted" data-testid="note-save-status">
          {STATUS_TEXT[status]}
        </p>
      </div>
      {status === 'conflict' && (
        <Notice kind="error" data-testid="note-conflict">
          This note was changed in another tab or on another device, so the changes here weren’t saved over it.{' '}
          <Button type="button" variant="secondary" className="mt-2 h-10" onClick={reload} data-testid="note-reload">
            Reload the note
          </Button>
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
        />
      </div>
      <PageCanvas strokes={strokes} pageColor={pageColor} ink={inkOf(tools)} onStrokes={onStrokes} onErase={onErase} />
    </main>
  )
}
