import type { PageText } from '~/shared/notes/ai-contract'
import type { Stroke } from '~/shared/notes/format'
import type { NoteAiFailure, NoteAiResult } from './notes-ai-client'

/** A page's text as the editor knows it: the server's answer, and the page's strokes when it was loaded or read. */
export interface KnownText {
  text: PageText
  strokes: readonly Stroke[]
}

/**
 * Whether a page's text is still its text: the server said it was current, and the page holds the very stroke list it
 * had when the text was loaded or read. Stroke lists are compared by identity, as a save plan compares them, so any
 * change since, even one undone to equal strokes, counts until the page is read again.
 */
export const isCurrentText = (known: KnownText | undefined, strokes: readonly Stroke[]): boolean =>
  known !== undefined && known.text.current && known.strokes === strokes

/**
 * The pages to read, in order: those with ink and no current text, and those the server said are unread whatever the
 * editor knows, as when Undo brought back a deleted page whose text was deleted with it.
 */
export const pagesToRead = (
  pages: readonly { id: string; strokes: readonly Stroke[] }[],
  texts: ReadonlyMap<string, KnownText>,
  unread: ReadonlySet<string> = new Set(),
): string[] =>
  pages
    .filter(
      (page) => page.strokes.length > 0 && (unread.has(page.id) || !isCurrentText(texts.get(page.id), page.strokes)),
    )
    .map((page) => page.id)

export interface ReadLoop {
  pageIds: readonly string[]
  /** One page's read. */
  read: (pageId: string, signal: AbortSignal) => Promise<NoteAiResult<PageText>>
  /** Aborted when the reader presses Stop. */
  signal: AbortSignal
  /** Before each read: how many pages are read, and how many there are. */
  onProgress: (done: number, total: number) => void
  onText: (text: PageText) => void
}

/**
 * Reads the pages one request after another, keeping each text as it comes, until all are read, the reader stops it,
 * or one is refused. Answers the refusal, or null when it finished or was stopped.
 */
export async function runReads(loop: ReadLoop): Promise<NoteAiFailure | null> {
  for (const [done, pageId] of loop.pageIds.entries()) {
    if (loop.signal.aborted) return null
    loop.onProgress(done, loop.pageIds.length)
    const result = await loop.read(pageId, loop.signal)
    if (!result.ok) return result.problem === 'stopped' || loop.signal.aborted ? null : result
    loop.onText(result.value)
  }
  return null
}

/** Waits for `promise`, or answers `'stopped'` as soon as `signal` aborts, as Stop must not wait on a save. */
export function untilStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<{ value: T } | 'stopped'> {
  if (signal.aborted) return Promise.resolve('stopped')
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve('stopped'), { once: true })
    void promise.then((value) => resolve({ value }))
  })
}
