import { useState } from 'react'
import type { Stroke } from '~/shared/notes/format'
import { resolvePageColor } from '~/shared/notes/palette'
import { PageCanvas, type StrokeInk } from './PageCanvas'
import { useSiteDark } from './use-site-dark'

const DEFAULT_INK: StrokeInk = { tool: 'pen', color: 'ink', width: 'medium' }

/** The note editor: an A4 page with a square grid, drawn on with a pen or a mouse. */
export function NoteEditor() {
  const [strokes, setStrokes] = useState<Stroke[]>([])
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
      <PageCanvas
        strokes={strokes}
        pageColor={pageColor}
        ink={DEFAULT_INK}
        onStrokes={(ended) => setStrokes((current) => [...current, ...ended])}
      />
    </main>
  )
}
