import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { type Dispatch, type FormEvent, type ReactNode, type SetStateAction, useEffect, useRef, useState } from 'react'
import { Button, Notice, TextField } from '~/client/features/account/ui'
import { fileSizeMessage, lengthMessage } from '~/client/features/book-details/book-facts'
import { uploadCover } from '~/client/features/book-details/details-client'
import { CoverAndDetails, type ReviewCover, useBeforeUnloadGuard } from '~/client/features/import/BookImporter'
import { discardUpload, fillDetails } from '~/client/features/import/import-client'
import { countText } from '~/client/features/import/import-problems'
import { LanguageField } from '~/client/features/import/LanguageField'
import { type CoverRefusal, refusalOf, wantsLookup } from '~/client/features/import/private-book-save'
import { StatusLine } from '~/client/features/import/StatusLine'
import { isAbort } from '~/client/lib/abort'
import { byteSize } from '~/client/lib/byte-size'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { FilledField } from '~/shared/import/details'
import { isBadIsbn } from '~/shared/import/isbn'
import { seriesForUpload } from '~/shared/import/series'
import type { InstanceLimits } from '~/shared/limits/limits'
import { finishAudiobook, sendChunk, startAudiobook } from './audiobook-client'
import { type AudiobookProblem, isResumable, problemText, READ_REASONS } from './audiobook-problems'
import { type AudiobookDraft, AudiobookReadError, readAudiobook } from './read-audiobook'
import { type UploadResult, uploadAll } from './upload'

type Stage =
  | { kind: 'reading'; done: number; total: number }
  | { kind: 'review'; draft: AudiobookDraft; error?: MessageDescriptor }
  | { kind: 'uploading'; draft: AudiobookDraft; id: string; sent: number }
  | { kind: 'stopped'; draft: AudiobookDraft; id: string; received: number[]; sent: number }
  | { kind: 'checking'; draft: AudiobookDraft }
  /** The audiobook is saved, and what it lacks is being looked up, so there is nothing to cancel or to lose. */
  | { kind: 'details'; draft: AudiobookDraft }

const sum = (bytes: readonly number[]) => bytes.reduce((n, b) => n + b, 0)

const FROM_TEXT: Record<AudiobookDraft['from'], MessageDescriptor> = {
  file: msg`Chapters from the file.`,
  files: msg`One chapter per file, in track order.`,
  parts: msg`The file has no chapters, so it’s split into parts of an hour.`,
}

/** The audiobook in a line: its length and size (as the page writes them), chapters and files. */
function summary(draft: AudiobookDraft, length: string, size: string): MessageDescriptor {
  const chapters = draft.chapters.length
  if (draft.type === 'mp4')
    return msg`${length} · ${plural(chapters, { one: '# chapter', other: '# chapters' })} · ${size} · M4B`
  const files = draft.files.length
  return msg`${length} · ${plural(chapters, { one: '# chapter', other: '# chapters' })} · ${size} · ${plural(files, { one: '# MP3 file', other: '# MP3 files' })}`
}

/** The details as they are sent, trimmed, and null when nothing is left. */
const detailsOf = ({ details }: AudiobookDraft) => ({
  description: details.description?.trim() || null,
  isbn: details.isbn?.trim() || null,
  publisher: details.publisher?.trim() || null,
  publishedYear: details.publishedYear,
  ...seriesForUpload(details),
})

interface AudiobookUploadOptions {
  stage: Stage
  setStage: Dispatch<SetStateAction<Stage>>
  cover: ReviewCover | null
  titleLookup: boolean
  onImported: (id: string, coverRefusal?: CoverRefusal, source?: File, filled?: FilledField[]) => Promise<void>
  onCancel: (error?: MessageDescriptor) => void
}

/** Manages audiobook upload, resume, finish, detail lookup, cancellation, and beforeunload protection. */
function useAudiobookUpload({ stage, setStage, cover, titleLookup, onImported, onCancel }: AudiobookUploadOptions) {
  const { i18n } = useLingui()
  const size = (bytes: number) => byteSize(i18n, bytes)
  const controller = useRef<AbortController | null>(null)
  const coverRefusal = useRef<CoverRefusal | undefined>(undefined)

  const busy = stage.kind === 'uploading' || stage.kind === 'stopped' || stage.kind === 'checking'
  useBeforeUnloadGuard(busy)
  useEffect(() => () => controller.current?.abort(), [])

  const refused = (draft: AudiobookDraft, id: string | null, problem: AudiobookProblem) => {
    if (id) discardUpload(id)
    setStage({ kind: 'review', draft, error: problemText(problem, size, i18n.locale) })
  }

  async function finishAndImport(draft: AudiobookDraft, id: string) {
    setStage({ kind: 'checking', draft })
    const finished = await finishAudiobook(id)
    if (!finished.ok) return refused(draft, id, finished.problem)
    let filled: FilledField[] = []
    if (wantsLookup(detailsOf(draft), cover !== null && !coverRefusal.current, titleLookup)) {
      setStage({ kind: 'details', draft })
      filled = (await fillDetails(id).catch(() => null))?.filled ?? []
    }
    await onImported(id, coverRefusal.current, undefined, filled.length ? filled : undefined)
  }

  async function upload(draft: AudiobookDraft, id: string, received: number[]) {
    const abort = new AbortController()
    controller.current = abort
    const showSent = (bytes: number) => setStage({ kind: 'uploading', draft, id, sent: bytes })
    showSent(sum(received))
    let result: UploadResult
    try {
      result = await uploadAll(
        draft.files,
        received,
        (n, offset, bytes, signal) => sendChunk(id, n, offset, bytes, signal),
        {
          signal: abort.signal,
          onProgress: showSent,
        },
      )
    } catch (error) {
      if (isAbort(error)) return
      return refused(draft, id, { code: 'failed' })
    }
    if (!result.ok) {
      if (isResumable(result.problem)) {
        setStage({ kind: 'stopped', draft, id, received: result.received, sent: sum(result.received) })
        return
      }
      return refused(draft, id, result.problem)
    }
    await finishAndImport(draft, id)
  }

  async function start(draft: AudiobookDraft) {
    const chapters = draft.chapters.map((chapter, i) => ({
      ...chapter,
      title: chapter.title.trim() || `Chapter ${i + 1}`,
    }))
    setStage({ kind: 'uploading', draft, id: '', sent: 0 })
    const started = await startAudiobook({
      title: draft.title.trim(),
      author: draft.author.trim(),
      narrator: draft.narrator.trim() || null,
      language: draft.language.trim(),
      details: detailsOf(draft),
      files: draft.files.map((file) => ({ type: draft.type, bytes: file.size })),
      chapters,
      cover: cover !== null,
    })
    if (!started.ok) return refused(draft, null, started.problem)
    const { id } = started.value
    coverRefusal.current = undefined
    if (cover) {
      const saved = await uploadCover(id, cover.blob, cover.from)
      if (!saved.ok) coverRefusal.current = refusalOf(saved.problem)
    }
    await upload(
      draft,
      id,
      draft.files.map(() => 0),
    )
  }

  function cancel() {
    controller.current?.abort()
    if ((stage.kind === 'uploading' || stage.kind === 'stopped') && stage.id) discardUpload(stage.id)
    onCancel()
  }

  return { start, resume: upload, cancel }
}

interface AudiobookImporterProps {
  files: File[]
  audioBytesUsed: number
  /** Whether the reader has new books looked up by title and author. */
  titleLookup: boolean
  limits: InstanceLimits
  onImported: (id: string, coverRefusal?: CoverRefusal, source?: File, filled?: FilledField[]) => Promise<void>
  onCancel: (error?: MessageDescriptor) => void
}

export function AudiobookImporter({
  files,
  audioBytesUsed,
  titleLookup,
  limits,
  onImported,
  onCancel,
}: AudiobookImporterProps) {
  const { i18n } = useLingui()
  const [stage, setStage] = useState<Stage>({ kind: 'reading', done: 0, total: files.length })
  const [cover, setCover] = useState<ReviewCover | null>(null)
  const cancelled = useRef(onCancel)
  cancelled.current = onCancel

  useEffect(() => {
    const reading = new AbortController()
    void readAudiobook(files, {
      audioBytesUsed,
      limits,
      signal: reading.signal,
      onProgress: (done, total) => !reading.signal.aborted && setStage({ kind: 'reading', done, total }),
    }).then(
      (draft) => !reading.signal.aborted && setStage({ kind: 'review', draft }),
      (error) => {
        if (reading.signal.aborted || isAbort(error)) return
        const problem = error instanceof AudiobookReadError ? error.problem : null
        cancelled.current(
          problemText(
            problem ?? { code: 'unreadable', reason: READ_REASONS.unknown },
            (bytes) => byteSize(i18n, bytes),
            i18n.locale,
          ),
        )
      },
    )
    return () => reading.abort()
  }, [files, audioBytesUsed, limits, i18n])

  const { start, resume, cancel } = useAudiobookUpload({
    stage,
    setStage,
    cover,
    titleLookup,
    onImported,
    onCancel,
  })

  if (stage.kind === 'reading')
    return (
      <div className="mt-4 grid justify-items-center gap-3 rounded-xl border-2 border-dashed border-line px-5 py-10">
        <StatusLine testId="audiobook-import-reading">
          <ReadingFiles done={countText(stage.done, i18n.locale)} total={countText(stage.total, i18n.locale)} />
        </StatusLine>
        <Button type="button" variant="secondary" onClick={() => onCancel()} data-testid="audiobook-import-cancel">
          <Trans>Cancel</Trans>
        </Button>
      </div>
    )

  const { draft } = stage

  return (
    <Review
      draft={draft}
      error={stage.kind === 'review' ? stage.error : undefined}
      cover={cover}
      onCover={setCover}
      locked={stage.kind !== 'review'}
      onChange={(next) => stage.kind === 'review' && setStage({ kind: 'review', draft: next })}
      onImport={() => void start(draft)}
      onCancel={cancel}
      progress={
        stage.kind === 'review' ? null : (
          <UploadStageProgress
            stage={stage}
            totalBytes={draft.bytes}
            onResume={(id, received) => void resume(draft, id, received)}
            onCancel={cancel}
          />
        )
      }
    />
  )
}

/** How many of the files have been read, as the page writes numbers. */
function ReadingFiles({ done, total }: { done: string; total: string }) {
  return (
    <Trans>
      Reading the files… {done} of {total}
    </Trans>
  )
}

function UploadStageProgress({
  stage,
  totalBytes,
  onResume,
  onCancel,
}: {
  stage: Exclude<Stage, { kind: 'reading' | 'review' }>
  totalBytes: number
  onResume: (id: string, received: number[]) => void
  onCancel: () => void
}) {
  if (stage.kind === 'uploading' || stage.kind === 'stopped')
    return (
      <UploadProgress
        sent={stage.sent}
        total={totalBytes}
        stopped={stage.kind === 'stopped'}
        onResume={stage.kind === 'stopped' ? () => onResume(stage.id, stage.received) : undefined}
        onCancel={onCancel}
      />
    )
  const isChecking = stage.kind === 'checking'
  return (
    <StatusLine testId={isChecking ? 'audiobook-import-checking' : 'audiobook-import-details'}>
      {isChecking ? <Trans>Checking the audiobook…</Trans> : <Trans>Looking up the cover and details…</Trans>}
    </StatusLine>
  )
}

function UploadProgress({
  sent,
  total,
  stopped,
  onResume,
  onCancel,
}: {
  sent: number
  total: number
  stopped: boolean
  onResume?: () => void
  onCancel: () => void
}) {
  const { t, i18n } = useLingui()
  const mb = (bytes: number) => Math.round(bytes / (1024 * 1024))
  const sentSize = t(fileSizeMessage(sent, intlLocale(i18n.locale)))
  const totalSize = t(fileSizeMessage(total, intlLocale(i18n.locale)))
  return (
    <div className="grid gap-3 rounded-xl border border-line bg-surface p-4">
      {stopped ? (
        <Notice kind="error" data-testid="audiobook-import-stopped">
          {t(problemText({ code: 'stopped' }, String, i18n.locale))}
        </Notice>
      ) : (
        <StatusLine testId="audiobook-import-uploading">
          <Trans>
            Uploading… {sentSize} of {totalSize}
          </Trans>
        </StatusLine>
      )}
      <progress
        aria-label={t`Uploading the audiobook`}
        aria-valuetext={t`${sentSize} of ${totalSize}`}
        max={Math.max(1, mb(total))}
        value={mb(sent)}
        className="h-2 w-full overflow-hidden rounded-full accent-accent"
        data-testid="audiobook-import-progress"
      />
      <div className="flex flex-wrap gap-3">
        {onResume && (
          <Button type="button" onClick={onResume} data-testid="audiobook-import-resume">
            <Trans>Resume</Trans>
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={onCancel} data-testid="audiobook-import-cancel">
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </div>
  )
}

interface AudiobookReviewProps {
  draft: AudiobookDraft
  error?: MessageDescriptor
  cover: ReviewCover | null
  onCover: (cover: ReviewCover | null) => void
  locked: boolean
  onChange: (draft: AudiobookDraft) => void
  onImport: () => void
  onCancel: () => void
  progress: ReactNode
}

function Review({
  draft,
  error,
  cover,
  onCover,
  locked,
  onChange,
  onImport,
  onCancel,
  progress,
}: AudiobookReviewProps) {
  const { t, i18n } = useLingui()
  const badIsbn = isBadIsbn(draft.details.isbn)
  const ready = Boolean(draft.title.trim() && draft.author.trim()) && !badIsbn
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!locked && ready) onImport()
  }
  const rename = (i: number, title: string) =>
    onChange({ ...draft, chapters: draft.chapters.map((c, j) => (j === i ? { ...c, title } : c)) })
  return (
    <form onSubmit={submit} aria-labelledby="audiobook-review-title" className="mt-4 space-y-6">
      <div>
        <h3 id="audiobook-review-title" className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink">
          <Trans>Review the audiobook</Trans>
        </h3>
        <p className="mt-1 text-[14px] text-muted tabular" data-testid="audiobook-summary">
          {t(summary(draft, t(lengthMessage(draft.totalMs)), t(fileSizeMessage(draft.bytes, intlLocale(i18n.locale)))))}
        </p>
        <p className="mt-1 text-[14px] text-muted">{t(FROM_TEXT[draft.from])}</p>
      </div>
      {error && (
        <Notice kind="error" id="audiobook-error" data-testid="audiobook-import-error">
          {t(error)}
        </Notice>
      )}

      <AudiobookPrimaryFields draft={draft} locked={locked} onChange={onChange} />

      <CoverAndDetails
        draft={draft}
        busy={locked}
        cover={cover}
        badIsbn={badIsbn}
        onCover={onCover}
        onChange={onChange}
      />

      <AudiobookChapters chapters={draft.chapters} locked={locked} onRename={rename} />

      {progress ?? (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={locked || !ready} data-testid="audiobook-import-submit">
            <Trans>Import</Trans>
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel} data-testid="audiobook-import-cancel">
            <Trans>Cancel</Trans>
          </Button>
        </div>
      )}
    </form>
  )
}

function AudiobookPrimaryFields({
  draft,
  locked,
  onChange,
}: {
  draft: AudiobookDraft
  locked: boolean
  onChange: (draft: AudiobookDraft) => void
}) {
  const { t } = useLingui()
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2" disabled={locked}>
      <legend className="sr-only">
        <Trans>Audiobook details</Trans>
      </legend>
      <TextField
        className="sm:col-span-2"
        label={t`Title`}
        name="title"
        data-testid="audiobook-import-title"
        required
        maxLength={300}
        value={draft.title}
        onChange={(event) => onChange({ ...draft, title: event.target.value })}
      />
      <TextField
        label={t`Author`}
        name="author"
        data-testid="audiobook-import-author"
        required
        maxLength={200}
        value={draft.author}
        onChange={(event) => onChange({ ...draft, author: event.target.value })}
      />
      <TextField
        label={t`Read by`}
        name="narrator"
        data-testid="audiobook-import-narrator"
        hint={t`Optional`}
        maxLength={200}
        value={draft.narrator}
        onChange={(event) => onChange({ ...draft, narrator: event.target.value })}
      />
      <LanguageField
        data-testid="audiobook-import-language"
        value={draft.language}
        onChange={(language) => onChange({ ...draft, language })}
      />
    </fieldset>
  )
}

function AudiobookChapters({
  chapters,
  locked,
  onRename,
}: {
  chapters: AudiobookDraft['chapters']
  locked: boolean
  onRename: (index: number, title: string) => void
}) {
  const { t } = useLingui()
  const chapterCount = chapters.length
  return (
    <fieldset disabled={locked}>
      <legend className="text-[14px] font-medium text-ink">
        <Trans>
          Chapters{' '}
          <span className="font-normal text-muted" data-testid="audiobook-import-chapter-count">
            ({chapterCount})
          </span>
        </Trans>
      </legend>
      <ol className="mt-3 divide-y divide-line rounded-xl border border-line">
        {chapters.map((chapter, i) => {
          const chapterNumber = i + 1
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: chapters have no id; their position is their identity here.
              key={i}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:px-4"
              data-testid="audiobook-import-chapter"
              data-key={chapterNumber}
            >
              <span className="w-9 shrink-0 text-right text-[13px] text-subtle tabular" aria-hidden>
                {chapterNumber}.
              </span>
              <div className="min-w-[160px] flex-1">
                <label htmlFor={`audio-chapter-${chapterNumber}`} className="sr-only">
                  <Trans>Chapter {chapterNumber} title</Trans>
                </label>
                <input
                  id={`audio-chapter-${chapterNumber}`}
                  value={chapter.title}
                  maxLength={300}
                  onChange={(e) => onRename(i, e.target.value)}
                  data-testid="audiobook-import-chapter-title"
                  data-key={chapterNumber}
                  className="h-11 w-full rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
                />
              </div>
              <span className="shrink-0 text-[13px] text-muted tabular">{t(lengthMessage(chapter.durationMs))}</span>
            </li>
          )
        })}
      </ol>
    </fieldset>
  )
}
