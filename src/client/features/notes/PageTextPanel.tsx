import { Trans, useLingui } from '@lingui/react/macro'
import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { type AiProvider, aiModelName, isAiModel } from '~/shared/lib/ai-models'
import type { PageText } from '~/shared/notes/ai-contract'
import type { EditorNote } from '~/shared/notes/contract'
import type { Stroke } from '~/shared/notes/format'
import type { EditorPage } from './history'
import { CopyButton, NoteAiProblemText, type NoteAiStop } from './NoteAi'
import type { KnownText } from './note-ai-loop'
import { readPageText } from './notes-ai-client'

/** The text the editor knows for each page: what the note opened with, then each page read since. */
export function usePageTexts({
  note,
  noteId,
  pages,
  latestPages,
  whenSaved,
}: {
  note: EditorNote | null
  noteId: string | null
  /** The pages the editor shows: a page's text goes when its page leaves the note, as the server deletes it. */
  pages: readonly EditorPage[]
  /** The editor's latest pages, read when a page is sent. */
  latestPages: () => readonly EditorPage[]
  whenSaved: () => Promise<boolean>
}) {
  const [texts, setTexts] = useState<ReadonlyMap<string, KnownText>>(
    () =>
      new Map(
        (note?.texts ?? []).map((text) => [
          text.pageId,
          /** The opening pages share the note's stroke lists, so this is the very list the page opens with. */
          { text, strokes: note?.pages.find((entry) => entry.id === text.pageId)?.page.strokes ?? [] },
        ]),
      ),
  )
  const [rereading, setRereading] = useState<string | null>(null)
  const [stops, setStops] = useState<ReadonlyMap<string, NoteAiStop>>(new Map())
  const running = useRef(false)

  /**
   * Deleting a page deletes its text on the server, so the editor forgets it too. Undo brings the page back without
   * it, and the next read asks the server again, which answers any text it still has without a call.
   */
  useEffect(() => {
    setTexts((known) => {
      const kept = [...known].filter(([pageId]) => pages.some((page) => page.id === pageId))
      return kept.length === known.size ? known : new Map(kept)
    })
  }, [pages])

  const keep = (text: PageText, strokes: readonly Stroke[]) =>
    setTexts((known) => new Map(known).set(text.pageId, { text, strokes }))

  const setStop = (pageId: string, stop: NoteAiStop | null) =>
    setStops((known) => {
      const next = new Map(known)
      if (stop) next.set(pageId, stop)
      else next.delete(pageId)
      return next
    })

  /** Reads one page again, once the note is saved, so the server reads what the page shows. */
  const readAgain = async (pageId: string) => {
    if (noteId === null || running.current) return
    running.current = true
    setRereading(pageId)
    setStop(pageId, null)
    try {
      if (!(await whenSaved())) {
        setStop(pageId, { ok: false, problem: 'unsaved' })
        return
      }
      const strokes = latestPages().find((page) => page.id === pageId)?.strokes ?? []
      const result = await readPageText(noteId, pageId, new AbortController().signal)
      if (result.ok) keep(result.value, strokes)
      else setStop(pageId, result)
    } finally {
      running.current = false
      setRereading(null)
    }
  }

  return { texts, keep, readAgain, rereading, stops }
}

const modelName = (model: string) => (isAiModel(model) ? aiModelName(model) : model)

/** The day a page was read, written for `locale`. */
const readDay = (readAt: string, locale: string) =>
  new Date(readAt).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })

/**
 * The text a model read from a page, under the page: as written, with its line breaks, then who read it and when, and
 * Copy. Once the page has changed since, it says so and offers to read it again.
 */
export function PageTextPanel({
  number,
  text,
  stale,
  reading,
  stop,
  provider,
  onReadAgain,
}: {
  number: number
  text: PageText
  stale: boolean
  reading: boolean
  stop: NoteAiStop | null
  provider: AiProvider
  onReadAgain: () => void
}) {
  const { t, i18n } = useLingui()
  const model = modelName(text.model)
  const day = <time dateTime={text.readAt}>{readDay(text.readAt, intlLocale(i18n.locale))}</time>
  return (
    <section
      aria-label={t`Text of page ${number}`}
      className="mx-auto mt-3 max-w-[900px] rounded-xl border border-line bg-surface px-4 py-3"
      data-testid="note-page-text"
    >
      {stale && (
        <div className="mb-2 flex flex-wrap items-center gap-2" data-testid="note-page-text-stale">
          <p className="text-[13.5px] font-medium">
            <Trans>This page changed after it was read.</Trans>
          </p>
          <Button
            type="button"
            variant="secondary"
            className="h-9 px-3 text-[13.5px]"
            onClick={onReadAgain}
            disabled={reading}
            aria-busy={reading || undefined}
            data-testid="note-page-text-read-again"
          >
            <RefreshCw className="size-4" aria-hidden />
            {reading ? t`Reading…` : t`Read again`}
          </Button>
        </div>
      )}
      {stop && (
        <Notice kind="error" data-testid="note-page-text-problem">
          <NoteAiProblemText stop={stop} provider={provider} />
        </Notice>
      )}
      <p
        className={`text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${stale ? 'text-muted' : ''}`}
        data-testid="note-page-text-body"
      >
        {text.text}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted" data-testid="note-page-text-by">
          <Trans>
            Read by {model} on {day}
          </Trans>
        </p>
        <CopyButton text={text.text} testId="note-page-text-copy" statusTestId="note-page-text-copied" />
      </div>
    </section>
  )
}
