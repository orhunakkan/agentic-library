import { useState } from 'react'
import type { Stroke } from '~/shared/notes/format'
import { resolvePageColor } from '~/shared/notes/palette'
import { PageCanvas } from './PageCanvas'
import { Toolbar } from './Toolbar'
import { INITIAL_TOOLS, inkOf, type ToolState } from './tools'
import { useSiteDark } from './use-site-dark'

/** The note editor: an A4 page with a square grid, drawn on with a pen or a mouse. */
export function NoteEditor() {
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [tools, setTools] = useState<ToolState>(INITIAL_TOOLS)
  const pageColor = resolvePageColor('auto', useSiteDark())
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
        <Toolbar tools={tools} pageColor={pageColor} onTools={setTools} />
      </div>
      <PageCanvas
        strokes={strokes}
        pageColor={pageColor}
        ink={inkOf(tools)}
        onStrokes={(ended) => setStrokes((current) => [...current, ...ended])}
      />
    </main>
  )
}
