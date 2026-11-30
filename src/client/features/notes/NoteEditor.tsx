import { useRef, useState } from 'react'
import type { Stroke } from '~/shared/notes/format'
import { resolvePageColor } from '~/shared/notes/palette'
import { ERASER_RADIUS, strokesHitBy } from './canvas/eraser'
import { addStrokes, canRedo, canUndo, eraseStrokes, type History, redo, startHistory, undo } from './history'
import { PageCanvas } from './PageCanvas'
import { Toolbar } from './Toolbar'
import { INITIAL_TOOLS, inkOf, type ToolState } from './tools'
import { useSiteDark } from './use-site-dark'

const NOTHING_ERASED: ReadonlySet<number> = new Set()

/** The note editor: an A4 page with a square grid, drawn on with a pen or a mouse. */
export function NoteEditor() {
  const [history, setHistory] = useState<History>(() => startHistory([]))
  const [tools, setTools] = useState<ToolState>(INITIAL_TOOLS)
  /** The strokes the eraser has touched in the drag under way, hidden at once and taken off when the drag ends. */
  const erasing = useRef<ReadonlySet<number>>(NOTHING_ERASED)
  const [hidden, setHidden] = useState<ReadonlySet<number>>(NOTHING_ERASED)
  const pageColor = resolvePageColor('auto', useSiteDark())

  const onStrokes = (ended: Stroke[]) => setHistory((current) => addStrokes(current, ended))

  const onErase = (path: number[] | null) => {
    if (path === null) {
      const touched = erasing.current
      erasing.current = NOTHING_ERASED
      setHidden(NOTHING_ERASED)
      setHistory((current) => eraseStrokes(current, touched))
      return
    }
    const hit = strokesHitBy(history.strokes, path, ERASER_RADIUS)
    const fresh = [...hit].filter((index) => !erasing.current.has(index))
    if (fresh.length === 0) return
    erasing.current = new Set([...erasing.current, ...fresh])
    setHidden(erasing.current)
  }

  const strokes = hidden.size === 0 ? history.strokes : history.strokes.filter((_, index) => !hidden.has(index))
  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[960px] px-3 pt-6 md:px-6 md:pt-10"
      style={{ paddingBottom: 'calc(96px + var(--player-h))' }}
    >
      <h1 className="mb-4 font-display text-[24px] font-bold tracking-[-0.02em] text-ink" data-testid="note-title">
        New note
      </h1>
      <div className="sticky top-[calc(var(--site-nav-h,0px)+8px)] z-10 mb-4">
        <Toolbar
          tools={tools}
          pageColor={pageColor}
          onTools={setTools}
          history={{
            canUndo: canUndo(history),
            canRedo: canRedo(history),
            onUndo: () => setHistory(undo),
            onRedo: () => setHistory(redo),
          }}
        />
      </div>
      <PageCanvas strokes={strokes} pageColor={pageColor} ink={inkOf(tools)} onStrokes={onStrokes} onErase={onErase} />
    </main>
  )
}
