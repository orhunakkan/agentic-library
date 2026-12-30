import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight, Eye, FileUp, LoaderCircle, Merge, Trash2 } from 'lucide-react'
import {
  type Dispatch,
  type DragEvent,
  type FormEvent,
  lazy,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button, Notice, TextField } from '~/client/features/account/ui'
import { problem, problemText } from '~/client/features/audiobook-import/audiobook-problems'
import { CoverChooser, coverSource, IMAGE_PROBLEMS } from '~/client/features/book-details/CoverChooser'
import { drawCover } from '~/client/features/book-details/cover-image'
import { LanguageField } from '~/client/features/import/LanguageField'
import { isAbort } from '~/client/lib/abort'
import { byteSize } from '~/client/lib/byte-size'
import { cn } from '~/client/lib/cn'
import { privateBookHref } from '~/shared/content/book-slug'
import { bookDirection, type TextDirection } from '~/shared/content/direction'
import { privateCover } from '~/shared/content/private-book'
import type { DraftBook, DraftChapter } from '~/shared/import/blocks'
import type { FilledField } from '~/shared/import/details'
import {
  BOOK_ROOM,
  chapterWords,
  dropChapter,
  ImportError,
  LEFT_OUT_REASONS,
  type LeftOutReason,
  mergeIntoPrevious,
  openBook,
  openEpub,
  type PicturePlan,
  planPictures,
  previewPages,
  renameChapter,
  saveableChapters,
  sourceKind,
} from '~/shared/import/draft'
import { isBadIsbn } from '~/shared/import/isbn'
import { DESCRIPTION_MAX, MAX_BOOK_IMAGES, MAX_SOURCE_BYTES, MB, PUBLISHER_MAX } from '~/shared/import/limits'
import type { PdfOverrides } from '~/shared/import/pdf/types'
import type { RenderContext } from '~/shared/import/render'
import { type Duplicate, duplicateQuery, skipQuery } from '~/shared/import/same-book'
import { parseSeriesNumber, SERIES_MAX, SERIES_NUMBER_PATTERN, seriesNumberText } from '~/shared/import/series'
import { fileSource, fileSourceOf, type KoreaderSource } from '~/shared/koreader/source'
import type { InstanceLimits } from '~/shared/limits/limits'
import { ImportQueue, savingText } from './ImportQueue'
import { BOOK_STEPS, findDuplicate } from './import-client'
import {
  BAD_ISBN,
  countText,
  importFileText,
  importSaveText,
  PICTURE_FAILED,
  READ_FAILED,
  REREAD_FAILED,
  SAVE_FAILED,
  SHARED_FILE_GONE,
  SOURCE_TOO_LARGE,
} from './import-problems'
import { type QueueItem, type QueueRead, type QueueSteps, queueFiles, runQueue } from './import-queue'
import { latestPick, type PickToken } from './latest-pick'
import { keepsNarration, type Narration, NarrationFailed, NarrationNote, NarrationStatus } from './NarrationImport'
import {
  checkNarration,
  importNarration,
  NARRATION_STEPS,
  type NarrationContext,
  type NarrationProgress,
  type NarrationReason,
  type NarrationResult,
} from './overlay-import'
import { PdfReading } from './PdfReading'
import type { PdfBook, PdfProgress, PdfRead } from './pdf-open'
import { pickerAccept, pickRefusal, routePick } from './pick'
import { drawPicture } from './picture-draw'
import { drawPictures, isPicture, prepareDraft, type ReviewPicture } from './prepare-draft'
import {
  type CoverFrom,
  type CoverRefusal,
  keptPictures,
  type SaveProgress,
  savePrivateBook,
} from './private-book-save'
import { StatusLine } from './StatusLine'

const AudiobookImporter = lazy(() =>
  import('~/client/features/audiobook-import/AudiobookImporter').then((m) => ({ default: m.AudiobookImporter })),
)

export interface ReviewCover {
  blob: Blob
  width: number
  height: number
  from: CoverFrom
}

interface PdfReview {
  book: PdfBook
  read: Omit<PdfRead, 'draft'>
  edited: boolean
  rereading: boolean
  run: number
}

interface ReviewSession {
  draft: DraftBook
  fileName: string
  pdf?: PdfReview
  koreader?: KoreaderSource | null
  narration?: Narration
}

type Stage =
  | { kind: 'pick'; error?: MessageDescriptor }
  | { kind: 'audio'; files: File[] }
  | { kind: 'reading'; fileName: string; progress?: PdfProgress; cancel?: () => void }
  | (ReviewSession & { kind: 'review'; error?: MessageDescriptor })
  | (ReviewSession & { kind: 'saving'; progress: SaveProgress })
  | { kind: 'queue'; items: QueueItem[]; running: boolean }
  /** The book is saved, and its narration is being imported as an audiobook. */
  | { kind: 'narrating'; progress: NarrationProgress }
  | { kind: 'narration-failed'; ebookId: string; reason: NarrationReason }

function sessionOf({ draft, fileName, pdf, koreader, narration }: ReviewSession): ReviewSession {
  return { draft, fileName, pdf, koreader, narration }
}

/** Closes the previous PDF document when switching books or unmounting the importer. */
function usePdfLifecycle(pdfBook: PdfBook | undefined) {
  const openPdfBook = useRef<PdfBook | undefined>(undefined)
  useEffect(() => {
    if (openPdfBook.current !== pdfBook) openPdfBook.current?.close()
    openPdfBook.current = pdfBook
  }, [pdfBook])
  useEffect(() => () => openPdfBook.current?.close(), [])
}

/** Asks the browser to confirm before leaving while a multi-step import is active. */
export function useBeforeUnloadGuard(active: boolean) {
  useEffect(() => {
    if (!active) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [active])
}

type ReviewStageState = Extract<Stage, { kind: 'review' }>

/** Why a file couldn't be read, in the page's language. */
function readFileProblem(error: unknown, otherwise: MessageDescriptor, locale: string): MessageDescriptor {
  return error instanceof ImportError ? importFileText(error.problem, locale) : otherwise
}

/** Checks whether a narrated EPUB's audio can be imported, falling back to an unreadable refusal on error. */
function checkEpubNarration(overlay: Narration['overlay'], context: NarrationContext) {
  return checkNarration(overlay, context).catch(() => ({
    kind: 'refused' as const,
    reason: msg`Its audio couldn’t be read.`,
  }))
}

/** Replaces the active review stage when the same pick and PDF document are still open. */
function updatePdfReview(
  setStage: Dispatch<SetStateAction<Stage>>,
  picks: ReturnType<typeof latestPick>,
  pick: PickToken,
  book: PdfBook,
  update: (current: ReviewStageState) => ReviewStageState,
) {
  setStage((current) =>
    picks.isCurrent(pick) && current.kind === 'review' && current.pdf?.book === book ? update(current) : current,
  )
}

/** Re-runs PDF layout with updated overrides while guarding stage updates against stale picks or closed books. */
async function rereadPdf(
  pdf: PdfReview,
  overrides: PdfOverrides,
  picks: ReturnType<typeof latestPick>,
  setStage: Dispatch<SetStateAction<Stage>>,
  locale: string,
) {
  const pick = picks.current()
  const updateReview = (update: (current: ReviewStageState) => ReviewStageState) =>
    updatePdfReview(setStage, picks, pick, pdf.book, update)
  updateReview((current) => ({ ...current, error: undefined, pdf: { ...pdf, rereading: true } }))
  try {
    const { draft: next, styles, report } = await pdf.book.reread(overrides)
    updateReview((current) => ({
      ...current,
      draft: { ...current.draft, chapters: next.chapters, pictures: next.pictures },
      pdf: {
        book: pdf.book,
        read: { styles, report, overrides },
        edited: false,
        rereading: false,
        run: pdf.run + 1,
      },
    }))
  } catch (error) {
    const message = readFileProblem(error, REREAD_FAILED, locale)
    updateReview((current) => ({ ...current, error: message, pdf: { ...pdf, rereading: false } }))
  }
}

interface FileReaderOptions {
  setStage: Dispatch<SetStateAction<Stage>>
  backToPicker: (error?: MessageDescriptor) => void
  picks: ReturnType<typeof latestPick>
  source: RefObject<File | undefined>
  audiobooks: boolean
  audioBytesUsed: number
  bookCount: number
  limits: InstanceLimits
  locale: string
}

/** Handles reading a single book file, PDF rereading, and asynchronous duplicate lookup. */
function useFileReader({
  setStage,
  backToPicker,
  picks,
  source,
  audiobooks,
  audioBytesUsed,
  bookCount,
  limits,
  locale,
}: FileReaderOptions) {
  /**
   * The book the reader already has of the file being reviewed, once the server has said. It is kept apart from the
   * stage, so an answer that comes while a save runs is still there if the save fails.
   */
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null)

  /** Shows a file as read for review, and asks meanwhile whether the reader already has its book. */
  function startReview(pick: PickToken, read: ReviewSession) {
    setStage({ kind: 'review', ...read })
    void findDuplicate(duplicateQuery(read.draft, read.koreader ?? null)).then((found) => {
      if (picks.isCurrent(pick)) setDuplicate(found)
    })
  }

  /** Reads an EPUB by slices, so a narrated one's audio stays on disk, then checks whether its narration can come too. */
  async function readEpubFile(file: File, pick: PickToken) {
    const { draft, overlay } = await openEpub(file)
    const koreader = epubSource(await fileSourceOf(file), draft)
    if (!picks.isCurrent(pick)) return
    startReview(pick, {
      draft,
      fileName: file.name,
      koreader,
      narration: overlay ? { overlay, check: null, keep: true } : undefined,
    })
    if (!overlay) return
    const check = await checkEpubNarration(overlay, { audiobooks, audioBytesUsed, bookCount, limits, locale })
    setStage((current) =>
      current.kind === 'review' && current.narration?.overlay === overlay
        ? { ...current, narration: { ...current.narration, check } }
        : current,
    )
  }

  async function readPdf(file: File, pick: PickToken) {
    const controller = new AbortController()
    const cancel = () => {
      controller.abort()
      picks.invalidate()
      backToPicker()
    }
    setStage({ kind: 'reading', fileName: file.name, cancel })
    const { book, koreader } = await openPdfWithSource(file, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (picks.isCurrent(pick)) setStage({ kind: 'reading', fileName: file.name, progress, cancel })
      },
    })
    if (!picks.isCurrent(pick)) {
      book.close()
      return
    }
    const { draft, styles, report, overrides } = book
    startReview(pick, {
      draft,
      fileName: file.name,
      pdf: { book, read: { styles, report, overrides }, edited: false, rereading: false, run: 0 },
      koreader,
    })
  }

  async function read(file: File) {
    const pick = picks.start()
    source.current = file
    setDuplicate(null)
    const kind = sourceKind(file.name)
    /** An EPUB is held to the limit without its narration's audio, which only reading its directory tells. */
    if (kind !== 'epub' && file.size > MAX_SOURCE_BYTES) return backToPicker(SOURCE_TOO_LARGE)
    try {
      if (kind === 'pdf') {
        await readPdf(file, pick)
        return
      }
      setStage({ kind: 'reading', fileName: file.name })
      if (kind === 'epub') {
        await readEpubFile(file, pick)
        return
      }
      const book = await readStandardBook(file, kind)
      if (picks.isCurrent(pick)) startReview(pick, { ...book, fileName: file.name })
    } catch (error) {
      if (!picks.isCurrent(pick)) return
      if (isAbort(error)) return backToPicker()
      backToPicker(readFileProblem(error, READ_FAILED, locale))
    }
  }

  const reread = (pdf: PdfReview, overrides: PdfOverrides) => rereadPdf(pdf, overrides, picks, setStage, locale)

  return { duplicate, read, reread }
}

interface QueueRunnerOptions {
  setStage: Dispatch<SetStateAction<Stage>>
  imageBytesUsed: number
  titleLookup: boolean
  limits: InstanceLimits
  locale: string
  onQueueDone?: () => void
}

/** Runs and cancels multi-file import queues. */
function useQueueRunner({ setStage, imageBytesUsed, titleLookup, limits, locale, onQueueDone }: QueueRunnerOptions) {
  const queueRun = useRef<AbortController | null>(null)
  const [stopping, setStopping] = useState(false)
  useEffect(() => () => queueRun.current?.abort(), [])

  /** Imports the waiting files one after another, as they were read, and lists what came of each. */
  async function runFiles(items: QueueItem[]) {
    const controller = new AbortController()
    queueRun.current = controller
    setStopping(false)
    setStage({ kind: 'queue', items, running: true })
    const steps: QueueSteps = {
      locale,
      imageBytesLeft: Math.max(0, limits.userPictureBytes - imageBytesUsed),
      titleLookup,
      read: readForQueue,
      duplicate: (draft, koreader) => findDuplicate(skipQuery(draft, koreader)),
      prepare: (draft, left) => prepareDraft(draft, { imageBytesLeft: left }),
      book: BOOK_STEPS,
    }
    const done = await runQueue(
      items,
      steps,
      (next) => setStage({ kind: 'queue', items: next, running: true }),
      controller.signal,
    )
    if (queueRun.current === controller) queueRun.current = null
    setStage({ kind: 'queue', items: done, running: false })
    onQueueDone?.()
  }

  function stopQueue() {
    setStopping(true)
    queueRun.current?.abort()
  }

  return { stopping, runFiles, stopQueue }
}

interface BookSaverOptions {
  setStage: Dispatch<SetStateAction<Stage>>
  source: RefObject<File | undefined>
  audioBytesUsed: number
  titleLookup: boolean
  limits: InstanceLimits
  locale: string
  onImported: (id: string, coverRefusal?: CoverRefusal, source?: File, filled?: FilledField[]) => Promise<void>
}

/** Saves a reviewed book and, when kept, imports its paired narration as an audiobook. */
function useBookSaver({ setStage, source, audioBytesUsed, titleLookup, limits, locale, onImported }: BookSaverOptions) {
  const narrationRun = useRef<AbortController | null>(null)
  useEffect(() => () => narrationRun.current?.abort(), [])

  /** Imports a saved book's narration as its paired audiobook; 'left' when the importer was left meanwhile. */
  async function saveNarration(
    narration: Narration,
    ebookId: string,
    book: Pick<DraftBook, 'title' | 'author' | 'language' | 'details'>,
    cover: ReviewCover | null,
  ): Promise<NarrationResult | 'left'> {
    const abort = new AbortController()
    narrationRun.current = abort
    const show = (progress: NarrationProgress) => {
      if (!abort.signal.aborted) setStage({ kind: 'narrating', progress })
    }
    show({ step: 'reading', done: 0, total: narration.overlay.audio.length })
    let result: NarrationResult
    try {
      result = await importNarration(
        { ebookId, overlay: narration.overlay, book, cover, audioBytesUsed, limits },
        NARRATION_STEPS,
        show,
        abort.signal,
      )
    } catch (error) {
      if (isAbort(error)) return 'left'
      result = { ok: false, reason: msg`Something went wrong while it was imported.` }
    } finally {
      if (narrationRun.current === abort) narrationRun.current = null
    }
    return abort.signal.aborted ? 'left' : result
  }

  async function save(
    session: ReviewSession,
    cover: ReviewCover | null,
    plan: PicturePlan,
    pictures: ReadonlyMap<number, ReviewPicture>,
  ) {
    const { draft, koreader, narration } = session
    const fail = (error: MessageDescriptor) => setStage({ kind: 'review', ...session, error })
    const saveable = saveableChapters(plan.chapters)
    if (!saveable.ok) return fail(importSaveText(saveable, locale))
    if (isBadIsbn(draft.details.isbn)) return fail(BAD_ISBN)
    const blobs = keptPictures(plan.uploads, (n) => pictures.get(n)?.blob)
    if (!blobs) return fail(PICTURE_FAILED)

    const { title, author, language, details } = draft
    const direction = { pageProgression: draft.pageProgression ?? null, textDirection: draft.textDirection ?? null }
    const saved = await savePrivateBook(
      {
        book: { title, author, language, ...details, ...direction },
        chapters: saveable.chapters,
        pictures: blobs,
        cover,
        koreader,
        titleLookup,
      },
      BOOK_STEPS,
      (progress) => setStage({ kind: 'saving', ...session, progress }),
    ).catch(() => null)
    if (!saved) return fail(SAVE_FAILED)
    if (!saved.ok) return fail(importSaveText(saved, locale))
    if (keepsNarration(narration)) {
      const narrated = await saveNarration(narration, saved.id, { title, author, language, details }, cover)
      /** The importer was left, as by following a link: the book is saved, and the page is already moving on. */
      if (narrated === 'left') return
      if (!narrated.ok) return setStage({ kind: 'narration-failed', ebookId: saved.id, reason: narrated.reason })
    }
    await onImported(saved.id, saved.coverRefusal, source.current, saved.filled)
  }

  return { save }
}

interface BookImporterProps {
  imageBytesUsed: number
  bookCount?: number
  /**
   * A book file handed over by the page, such as one shared to Folio or a free book fetched from Project Gutenberg. It
   * is picked once per key, as if it had been chosen; a new key picks the file it comes with.
   */
  offered?: { file: File; key: string }
  /** Why a file shared to Folio couldn't be given: swept or already taken, or too large to keep. */
  initialProblem?: 'gone' | 'too-large'
  limits: InstanceLimits
  audiobooks?: boolean
  audioBytesUsed?: number
  /** Whether the reader has new books looked up by title and author. */
  titleLookup?: boolean
  /**
   * Told each book saved, with the file it was read from when it was a single book file (not an audiobook), and what
   * was filled in from its ISBN.
   */
  onImported: (id: string, coverRefusal?: CoverRefusal, source?: File, filled?: FilledField[]) => Promise<void>
  /** Called each time a queue of several files stops, so the page can list the books it imported. */
  onQueueDone?: () => void
  /** Told whether the importer is saving, uploading or running a queue, when an offered file has to wait. */
  onBusy?: (busy: boolean) => void
}

interface OfferedImportOptions {
  stage: Stage
  offered?: { file: File; key: string }
  initialProblem?: 'gone' | 'too-large'
  onBusy?: (busy: boolean) => void
  onPick: (files: File[]) => void
  onProblem: (error: MessageDescriptor) => void
}

/** Syncs busy state, picks each offered file once when free, and reports an initial shared-file problem once. */
function useOfferedImport({ stage, offered, initialProblem, onBusy, onPick, onProblem }: OfferedImportOptions) {
  /** Saving, an audiobook's form or upload, or a queue running: a new file would cut it off, so an offered one waits. */
  const busy =
    stage.kind === 'saving' ||
    stage.kind === 'audio' ||
    stage.kind === 'narrating' ||
    (stage.kind === 'queue' && stage.running)
  useEffect(() => {
    onBusy?.(busy)
  }, [busy, onBusy])

  const offeredKey = useRef<string | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: an offered file is picked once per key, when it arrives or the importer is free again; a later pick is the reader's own.
  useEffect(() => {
    if (!offered || busy || offeredKey.current === offered.key) return
    offeredKey.current = offered.key
    onPick([offered.file])
  }, [offered?.key, busy])

  const problemShown = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: why a shared file couldn't be given is said once, when the page learns it.
  useEffect(() => {
    if (!initialProblem || problemShown.current) return
    problemShown.current = true
    onProblem(initialProblem === 'gone' ? SHARED_FILE_GONE : SOURCE_TOO_LARGE)
  }, [initialProblem])
}

interface ImportStageViewProps {
  stage: Stage
  audiobooks: boolean
  imageBytesUsed: number
  audioBytesUsed: number
  titleLookup: boolean
  limits: InstanceLimits
  duplicate: Duplicate | null
  stopping: boolean
  setStage: Dispatch<SetStateAction<Stage>>
  onPick: (files: File[]) => void
  onBackToPicker: (error?: MessageDescriptor) => void
  onStopQueue: () => void
  onRetryQueue: (items: QueueItem[]) => void
  onImported: (id: string, coverRefusal?: CoverRefusal, source?: File, filled?: FilledField[]) => Promise<void>
  onReread: (pdf: PdfReview, overrides: PdfOverrides) => void
  onSave: (
    session: ReviewSession,
    cover: ReviewCover | null,
    plan: PicturePlan,
    pictures: ReadonlyMap<number, ReviewPicture>,
  ) => void
  onCancelReview: () => void
}

function ImportStageView({
  stage,
  audiobooks,
  imageBytesUsed,
  audioBytesUsed,
  titleLookup,
  limits,
  duplicate,
  stopping,
  setStage,
  onPick,
  onBackToPicker,
  onStopQueue,
  onRetryQueue,
  onImported,
  onReread,
  onSave,
  onCancelReview,
}: ImportStageViewProps) {
  if (stage.kind === 'pick')
    return <Picker error={stage.error} reading={null} audiobooks={audiobooks} onFiles={onPick} />
  if (stage.kind === 'reading')
    return (
      <Picker reading={{ progress: stage.progress, cancel: stage.cancel }} audiobooks={audiobooks} onFiles={onPick} />
    )
  if (stage.kind === 'queue')
    return (
      <ImportQueue
        items={stage.items}
        running={stage.running}
        stopping={stopping}
        onStop={onStopQueue}
        onRetry={() => onRetryQueue(stage.items)}
        onDone={() => onBackToPicker()}
      />
    )
  if (stage.kind === 'narrating') return <NarrationStatus progress={stage.progress} />
  if (stage.kind === 'narration-failed') return <NarrationFailed ebookId={stage.ebookId} reason={stage.reason} />
  if (stage.kind === 'audio')
    return (
      <Suspense
        fallback={
          <p className="mt-4 text-[14.5px] text-muted" data-testid="audiobook-import-loading">
            <Trans>Loading the audiobook importer…</Trans>
          </p>
        }
      >
        <AudiobookImporter
          files={stage.files}
          audioBytesUsed={audioBytesUsed}
          titleLookup={titleLookup}
          limits={limits}
          onImported={onImported}
          onCancel={onBackToPicker}
        />
      </Suspense>
    )
  return (
    <ReviewStage
      stage={stage}
      imageBytesUsed={imageBytesUsed}
      userPictureBytes={limits.userPictureBytes}
      duplicate={duplicate}
      setStage={setStage}
      onReread={onReread}
      onSave={onSave}
      onCancel={onCancelReview}
    />
  )
}

export function BookImporter({
  imageBytesUsed,
  audiobooks = false,
  audioBytesUsed = 0,
  titleLookup = false,
  bookCount = 0,
  limits,
  offered,
  initialProblem,
  onImported,
  onQueueDone,
  onBusy,
}: BookImporterProps) {
  const { i18n } = useLingui()
  const size = (bytes: number) => byteSize(i18n, bytes)
  const [stage, setStage] = useState<Stage>({ kind: 'pick' })
  const backToPicker = (error?: MessageDescriptor) => setStage({ kind: 'pick', error })
  const [picks] = useState(latestPick)
  /** The book file being read or reviewed, which `onImported` names once it is saved. */
  const source = useRef<File | undefined>(undefined)

  const pdfBook = stage.kind === 'review' || stage.kind === 'saving' ? stage.pdf?.book : undefined
  usePdfLifecycle(pdfBook)

  const { duplicate, read, reread } = useFileReader({
    setStage,
    backToPicker,
    picks,
    source,
    audiobooks,
    audioBytesUsed,
    bookCount,
    limits,
    locale: i18n.locale,
  })
  const { stopping, runFiles, stopQueue } = useQueueRunner({
    setStage,
    imageBytesUsed,
    titleLookup,
    limits,
    locale: i18n.locale,
    onQueueDone,
  })
  const { save } = useBookSaver({
    setStage,
    source,
    audioBytesUsed,
    titleLookup,
    limits,
    locale: i18n.locale,
    onImported,
  })

  /** A saved book whose narration is still to come: leaving now would keep the book and lose its audiobook. */
  const narrationToCome =
    stage.kind === 'saving' && stage.progress.stage === 'details' && keepsNarration(stage.narration)
  const asksBeforeLeaving = (stage.kind === 'queue' && stage.running) || stage.kind === 'narrating' || narrationToCome
  useBeforeUnloadGuard(asksBeforeLeaving)

  function pick(files: File[]) {
    const route = routePick(files)
    if (!route) return
    const refused = pickRefusal(route.kind, bookCount, limits.books, i18n.locale)
    if (refused) {
      picks.invalidate()
      return backToPicker(refused)
    }
    if (route.kind === 'book') return void read(route.file)
    picks.invalidate()
    if (route.kind === 'books')
      return void runFiles(queueFiles(route.files, { bookCount, maxBooks: limits.books, locale: i18n.locale }))
    if (route.kind === 'mixed') return backToPicker(problemText(problem('mixed'), size, i18n.locale))
    if (!audiobooks) return backToPicker(problemText(problem('off'), size, i18n.locale))
    setStage({ kind: 'audio', files: route.files })
  }

  useOfferedImport({
    stage,
    offered,
    initialProblem,
    onBusy,
    onPick: pick,
    onProblem: backToPicker,
  })

  return (
    <ImportStageView
      stage={stage}
      audiobooks={audiobooks}
      imageBytesUsed={imageBytesUsed}
      audioBytesUsed={audioBytesUsed}
      titleLookup={titleLookup}
      limits={limits}
      duplicate={duplicate}
      stopping={stopping}
      setStage={setStage}
      onPick={pick}
      onBackToPicker={backToPicker}
      onStopQueue={stopQueue}
      onRetryQueue={(items) => void runFiles(items)}
      onImported={onImported}
      onReread={(pdf, overrides) => void reread(pdf, overrides)}
      onSave={(session, cover, plan, pictures) => void save(session, cover, plan, pictures)}
      onCancelReview={() => {
        picks.invalidate()
        backToPicker()
      }}
    />
  )
}

function ReviewStage({
  stage,
  imageBytesUsed,
  userPictureBytes,
  duplicate,
  setStage,
  onReread,
  onSave,
  onCancel,
}: {
  stage: Extract<Stage, { kind: 'review' | 'saving' }>
  imageBytesUsed: number
  userPictureBytes: number
  duplicate: Duplicate | null
  setStage: Dispatch<SetStateAction<Stage>>
  onReread: (pdf: PdfReview, overrides: PdfOverrides) => void
  onSave: (
    session: ReviewSession,
    cover: ReviewCover | null,
    plan: PicturePlan,
    pictures: ReadonlyMap<number, ReviewPicture>,
  ) => void
  onCancel: () => void
}) {
  const { pdf } = stage
  return (
    <Review
      key={`${stage.fileName}:${pdf?.run ?? 0}`}
      draft={stage.draft}
      error={stage.kind === 'review' ? stage.error : undefined}
      saving={stage.kind === 'saving' ? stage.progress : null}
      imageBytesLeft={Math.max(0, userPictureBytes - imageBytesUsed)}
      userPictureBytes={userPictureBytes}
      duplicate={duplicate}
      chaptersLocked={pdf?.rereading ?? false}
      narration={stage.narration}
      onNarration={(keep) =>
        setStage((current) =>
          current.kind === 'review' && current.narration
            ? { ...current, narration: { ...current.narration, keep } }
            : current,
        )
      }
      howRead={
        pdf && (
          <PdfReading
            styles={pdf.read.styles}
            report={pdf.read.report}
            overrides={pdf.read.overrides}
            edited={pdf.edited}
            rereading={pdf.rereading}
            disabled={stage.kind === 'saving'}
            onReread={(overrides) => onReread(pdf, overrides)}
          />
        )
      }
      onChange={(draft) => {
        const nextPdf = pdf && { ...pdf, edited: pdf.edited || draft.chapters !== stage.draft.chapters }
        setStage({ kind: 'review', ...sessionOf(stage), draft, pdf: nextPdf })
      }}
      onSave={(draft, cover, plan, pictures) => onSave({ ...sessionOf(stage), draft }, cover, plan, pictures)}
      onCancel={onCancel}
    />
  )
}

/** Reads a Kindle book with mobi-open.ts, downloaded when one is first picked. It has no fingerprints: KOReader can't sync it. */
const readKindleFile = async (file: File) => (await import('./mobi-open')).openMobi(file)

/** Reads a non-PDF book file (Kindle or any format handled by `openBook`) and its optional KOReader fingerprints. */
async function readStandardBook(
  file: File,
  kind: ReturnType<typeof sourceKind>,
): Promise<{ draft: DraftBook; koreader?: KoreaderSource | null }> {
  if (kind === 'mobi') return { draft: await readKindleFile(file) }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const draft = await openBook(file.name, bytes)
  return { draft, koreader: epubSource(fileSource(file.name, bytes), draft) }
}

interface PdfOpenOptions {
  signal?: AbortSignal
  onProgress?: (progress: PdfProgress) => void
}

/** Opens a PDF after fingerprinting its bytes before pdf.js's worker can transfer them. */
async function openPdfWithSource(
  file: File,
  options?: PdfOpenOptions,
): Promise<{ book: PdfBook; koreader: KoreaderSource | null }> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  /** Fingerprinted before pdf.js is given the bytes, as its worker may take them. */
  const source = fileSource(file.name, bytes)
  const { openPdf } = await import('./pdf-open')
  const book = await openPdf(file.name, bytes, options)
  const koreader = source && { ...source, pdfPages: book.report.pages }
  return { book, koreader }
}

/** Reads a file for the queue as the review would first read it, keeping a PDF open until its book is saved. */
async function readForQueue(file: File): Promise<QueueRead> {
  const kind = sourceKind(file.name)
  if (kind !== 'pdf') return readStandardBook(file, kind)
  const { book, koreader } = await openPdfWithSource(file)
  return { draft: book.draft, close: () => book.close(), koreader }
}

/** A file's fingerprints with an EPUB's spine, so KOReader can find its book; null for a file KOReader can't sync. */
function epubSource(source: KoreaderSource | null, draft: DraftBook): KoreaderSource | null {
  return source && (draft.spine ? { ...source, spine: draft.spine } : source)
}

interface Reading {
  progress?: PdfProgress
  cancel?: () => void
}

const DRAWING_NOTICE_MS = 1000

/** The largest book file the picker takes, in megabytes. */
const megabytes = MAX_SOURCE_BYTES / MB

function progressText(progress: PdfProgress | undefined, locale: string): MessageDescriptor {
  if (!progress) return msg`Reading the file…`
  const done = countText(progress.done, locale)
  const total = countText(progress.total, locale)
  if (progress.stage === 'drawing') return msg`Drawing pictures… ${done} of ${total}`
  return msg`Reading page ${done} of ${total}…`
}

function ReadingStatus({ reading }: { reading: Reading }) {
  const { t, i18n } = useLingui()
  const { progress, cancel } = reading
  const drawing = progress?.stage === 'drawing'
  const [showDrawing, setShowDrawing] = useState(false)
  useEffect(() => {
    if (!drawing) return
    const timer = setTimeout(() => setShowDrawing(true), DRAWING_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [drawing])
  const [lastPage, setLastPage] = useState<PdfProgress | null>(null)
  useEffect(() => {
    if (progress?.stage === 'reading') setLastPage(progress)
  }, [progress])
  if (!cancel)
    return (
      <StatusLine testId="import-reading">
        <Trans>Reading the file…</Trans>
      </StatusLine>
    )
  const shown = drawing && showDrawing ? progress : (lastPage ?? progress)
  return (
    <div className="grid w-full max-w-[360px] justify-items-center gap-3">
      <StatusLine testId="import-reading">{t(progressText(shown, i18n.locale))}</StatusLine>
      <progress
        aria-label={t`Reading the PDF`}
        max={shown?.total || 1}
        value={shown?.done ?? 0}
        className="h-2 w-full overflow-hidden rounded-full accent-accent"
        data-testid="import-reading-progress"
      />
      <Button type="button" variant="secondary" onClick={cancel} data-testid="import-reading-cancel">
        <Trans>Cancel</Trans>
      </Button>
    </div>
  )
}

function Picker({
  error,
  reading,
  audiobooks,
  onFiles,
}: {
  error?: MessageDescriptor
  reading: Reading | null
  audiobooks: boolean
  onFiles: (files: File[]) => void
}) {
  const { t, i18n } = useLingui()
  const [over, setOver] = useState(false)
  const id = useId()
  const drop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const files = [...e.dataTransfer.files]
    if (files.length && !reading) onFiles(files)
  }
  return (
    <div>
      {error && (
        <Notice kind="error" id={`${id}-error`} data-testid="import-pick-error">
          {t(error)}
        </Notice>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target only; the file input inside is the control. */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        data-testid="drop-zone"
        className={cn(
          'mt-4 grid place-items-center gap-3 rounded-xl border-2 border-dashed px-5 py-10 text-center transition',
          over ? 'border-accent bg-accent-soft' : 'border-line',
        )}
      >
        {reading ? (
          <ReadingStatus reading={reading} />
        ) : (
          <>
            <FileUp className="size-7 text-subtle" aria-hidden />
            <div>
              <input
                id={`${id}-file`}
                type="file"
                accept={pickerAccept(audiobooks)}
                multiple
                className="peer sr-only"
                data-testid="import-file"
                aria-describedby={`${id}-hint ${id}-several-hint ${id}-audio-hint${error ? ` ${id}-error` : ''}`}
                onChange={(e) => {
                  const files = [...(e.currentTarget.files ?? [])]
                  e.currentTarget.value = ''
                  if (files.length) onFiles(files)
                }}
              />
              <label
                htmlFor={`${id}-file`}
                className="inline-flex h-12 cursor-pointer items-center rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent transition peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface hover:brightness-105"
              >
                <Trans>Choose book files</Trans>
              </label>
            </div>
            <p id={`${id}-hint`} className="max-w-[46ch] text-[13.5px] leading-relaxed text-muted">
              <Trans>
                Choose an EPUB, PDF, Markdown, text, HTML, Word (.docx), FictionBook or DRM-free Kindle (.mobi, .azw3)
                file, or a ZIP of Markdown files, up to {megabytes} MB, or drop it here. The file is read in your
                browser and is not uploaded.
              </Trans>
            </p>
            <p id={`${id}-several-hint`} className="max-w-[46ch] text-[13.5px] leading-relaxed text-muted">
              <Trans>
                Choose several to import them one after another, as they are. Choose one to review it first.
              </Trans>
            </p>
            <p id={`${id}-audio-hint`} className="max-w-[46ch] text-[13.5px] leading-relaxed text-muted">
              {audiobooks
                ? t`An audiobook is one M4B file, or all the MP3 files of one audiobook: pick them together. An EPUB with its own narration may be larger, up to your audiobook limit, and its narration is uploaded as an audiobook.`
                : t(problemText(problem('off'), String, i18n.locale))}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

interface ReviewProps {
  draft: DraftBook
  error?: MessageDescriptor
  saving: SaveProgress | null
  imageBytesLeft: number
  userPictureBytes: number
  /** The book the reader already has of this file, if any. */
  duplicate: Duplicate | null
  howRead?: ReactNode
  chaptersLocked?: boolean
  /** A narrated EPUB's narration, and the reader's choice to import it or not. */
  narration?: Narration
  onNarration?: (keep: boolean) => void
  onChange: (draft: DraftBook) => void
  onSave: (
    draft: DraftBook,
    cover: ReviewCover | null,
    plan: PicturePlan,
    pictures: ReadonlyMap<number, ReviewPicture>,
  ) => void
  onCancel: () => void
}

function useReviewPictures(draft: DraftBook): { pictures: ReadonlyMap<number, ReviewPicture>; ready: boolean } {
  const [pictures, setPictures] = useState<ReadonlyMap<number, ReviewPicture>>(new Map())
  const [ready, setReady] = useState(false)
  const opened = useRef(draft.chapters)
  const sources = draft.pictures
  useEffect(() => {
    const controller = new AbortController()
    const urls: string[] = []
    drawPictures({ chapters: opened.current, pictures: sources }, drawPicture, controller.signal).then(
      (drawn) => {
        for (const picture of drawn.values()) {
          if (!picture.blob) continue
          picture.url = URL.createObjectURL(picture.blob)
          urls.push(picture.url)
        }
        setPictures(drawn)
        setReady(true)
      },
      () => {},
    )
    return () => {
      controller.abort()
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [sources])
  return { pictures, ready }
}

function Review({
  draft,
  error,
  saving,
  imageBytesLeft,
  userPictureBytes,
  duplicate,
  howRead,
  chaptersLocked = false,
  narration,
  onNarration,
  onChange,
  onSave,
  onCancel,
}: ReviewProps) {
  const { t } = useLingui()
  const duplicateId = useId()
  const [preview, setPreview] = useState<number | null>(null)
  const [cover, setCover] = useState<ReviewCover | null>(null)
  const words = useMemo(() => draft.chapters.map(chapterWords), [draft.chapters])
  const setChapters = (chapters: DraftChapter[]) => onChange({ ...draft, chapters })
  const busy = saving !== null
  const badIsbn = isBadIsbn(draft.details.isbn)
  const { pictures, ready } = useReviewPictures(draft)
  const plan = useMemo(
    () => planPictures(draft.chapters, (n) => pictures.get(n)?.state, BOOK_ROOM(imageBytesLeft)),
    [draft.chapters, pictures, imageBytesLeft],
  )
  const hasPictures = draft.chapters.some((c) => c.blocks.some(isPicture))
  /** Saving waits for the pictures to be drawn, and for the narration's audio to be checked. */
  const reading = (hasPictures && !ready) || narration?.check === null
  const context = useMemo<RenderContext>(
    () => ({
      imageSrc: (n) => pictures.get(n)?.url ?? '',
      imageSize: (n) => {
        const state = pictures.get(n)?.state
        return plan.numbers.has(n) && state?.ok ? { width: state.width, height: state.height } : null
      },
    }),
    [pictures, plan],
  )
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!busy && !reading) onSave(draft, cover, plan, pictures)
  }
  const edit = (chapters: DraftChapter[], removed: number) => {
    setChapters(chapters)
    if (preview === null) return
    if (preview === removed) setPreview(null)
    else if (preview > removed) setPreview(preview - 1)
  }

  return (
    <form onSubmit={submit} aria-labelledby="review-title" className="space-y-6">
      <div>
        <h3 id="review-title" className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink">
          <Trans>Review before saving</Trans>
        </h3>
        <p className="mt-1 text-[14px] text-muted">
          {duplicate ? (
            <Trans>Check the details and chapters. Nothing is saved until you choose Import anyway.</Trans>
          ) : (
            <Trans>Check the details and chapters. Nothing is saved until you choose Save to my shelf.</Trans>
          )}
        </p>
      </div>
      {error && (
        <Notice kind="error" id="import-error" data-testid="import-error">
          {t(error)}
        </Notice>
      )}

      <PrimaryBookFields draft={draft} busy={busy} onChange={onChange} />

      <CoverAndDetails
        draft={draft}
        busy={busy}
        cover={cover}
        badIsbn={badIsbn}
        onCover={setCover}
        onChange={onChange}
      />

      {howRead}

      {narration && <NarrationNote narration={narration} disabled={busy} onKeep={(keep) => onNarration?.(keep)} />}

      <ChapterList
        chapters={draft.chapters}
        words={words}
        preview={preview}
        disabled={busy || chaptersLocked}
        hasPictures={hasPictures}
        reading={reading}
        plan={plan}
        imageBytesLeft={imageBytesLeft}
        userPictureBytes={userPictureBytes}
        onRename={(i, title) => setChapters(renameChapter(draft.chapters, i, title))}
        onTogglePreview={(i) => setPreview(preview === i ? null : i)}
        onMerge={(i) => edit(mergeIntoPrevious(draft.chapters, i), i)}
        onDrop={(i) => edit(dropChapter(draft.chapters, i), i)}
      />

      {preview !== null && draft.chapters[preview] && (
        <Preview
          index={preview}
          chapter={draft.chapters[preview]}
          language={draft.language}
          direction={bookDirection(draft.language, draft.textDirection)}
          context={context}
          onClose={() => setPreview(null)}
        />
      )}

      {duplicate && <DuplicateNotice id={duplicateId} duplicate={duplicate} />}

      <ReviewActions
        busy={busy}
        reading={reading}
        emptyChapters={draft.chapters.length === 0}
        duplicate={duplicate !== null}
        duplicateId={duplicateId}
        saving={saving}
        onCancel={onCancel}
      />
    </form>
  )
}

function PrimaryBookFields({
  draft,
  busy,
  onChange,
}: {
  draft: DraftBook
  busy: boolean
  onChange: (draft: DraftBook) => void
}) {
  const { t } = useLingui()
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2" disabled={busy}>
      <legend className="sr-only">
        <Trans>Book details</Trans>
      </legend>
      <TextField
        className="sm:col-span-2"
        label={t`Title`}
        name="title"
        data-testid="import-title"
        required
        maxLength={300}
        value={draft.title}
        onChange={(e) => onChange({ ...draft, title: e.target.value })}
      />
      <TextField
        label={t`Author`}
        name="author"
        data-testid="import-author"
        required
        maxLength={200}
        value={draft.author}
        onChange={(e) => onChange({ ...draft, author: e.target.value })}
      />
      <LanguageField
        data-testid="import-language"
        value={draft.language}
        onChange={(language) => onChange({ ...draft, language })}
      />
    </fieldset>
  )
}

function ReviewActions({
  busy,
  reading,
  emptyChapters,
  duplicate,
  duplicateId,
  saving,
  onCancel,
}: {
  busy: boolean
  reading: boolean
  emptyChapters: boolean
  duplicate: boolean
  duplicateId: string
  saving: SaveProgress | null
  onCancel: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        disabled={busy || reading || emptyChapters}
        aria-describedby={duplicate ? duplicateId : undefined}
        data-testid="import-save"
      >
        {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
        {duplicate ? <Trans>Import anyway</Trans> : <Trans>Save to my shelf</Trans>}
      </Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={onCancel} data-testid="import-choose-another">
        <Trans>Choose another file</Trans>
      </Button>
      {saving && (
        <p role="status" className="text-[14px] text-muted" data-testid="import-saving">
          {t(savingText(saving))}
        </p>
      )}
    </div>
  )
}

function ChapterList({
  chapters,
  words,
  preview,
  disabled,
  hasPictures,
  reading,
  plan,
  imageBytesLeft,
  userPictureBytes,
  onRename,
  onTogglePreview,
  onMerge,
  onDrop,
}: {
  chapters: readonly DraftChapter[]
  words: readonly number[]
  preview: number | null
  disabled: boolean
  hasPictures: boolean
  reading: boolean
  plan: PicturePlan
  imageBytesLeft: number
  userPictureBytes: number
  onRename: (index: number, title: string) => void
  onTogglePreview: (index: number) => void
  onMerge: (index: number) => void
  onDrop: (index: number) => void
}) {
  const chapterCount = chapters.length
  return (
    <fieldset disabled={disabled}>
      <legend className="text-[14px] font-medium text-ink">
        <Trans>
          Chapters{' '}
          <span className="font-normal text-muted" data-testid="import-chapter-count">
            ({chapterCount})
          </span>
        </Trans>
      </legend>
      {hasPictures && (
        <PictureSummary
          reading={reading}
          plan={plan}
          imageBytesLeft={imageBytesLeft}
          userPictureBytes={userPictureBytes}
        />
      )}
      <ol className="mt-3 divide-y divide-line rounded-xl border border-line">
        {chapters.map((chapter, i) => (
          <ChapterRow
            // biome-ignore lint/suspicious/noArrayIndexKey: chapters have no id; the index is their identity here.
            key={i}
            index={i}
            chapter={chapter}
            words={words[i] ?? 0}
            previewing={preview === i}
            onRename={(title) => onRename(i, title)}
            onPreview={() => onTogglePreview(i)}
            onMerge={() => onMerge(i)}
            onDrop={() => onDrop(i)}
          />
        ))}
      </ol>
      {chapters.length === 0 && (
        <p className="mt-3 text-[14px] text-muted" data-testid="import-no-chapters">
          <Trans>Every chapter has been dropped.</Trans>
        </p>
      )}
    </fieldset>
  )
}

/** Says the reader already has the book, and how it was found, with a link to the one they have. */
function DuplicateNotice({ id, duplicate }: { id: string; duplicate: Duplicate }) {
  const { title, author, by } = duplicate
  return (
    <Notice kind="warning" id={id} data-testid="import-duplicate">
      {by === 'file' && (
        <Trans>
          You already have this file: “{title}” by {author}.
        </Trans>
      )}
      {by === 'isbn' && (
        <Trans>
          You already have a book with this ISBN: “{title}” by {author}.
        </Trans>
      )}
      {by === 'title' && (
        <Trans>
          You already have “{title}” by {author}.
        </Trans>
      )}{' '}
      <a
        href={privateBookHref(duplicate.id)}
        className="font-medium underline underline-offset-2"
        data-testid="import-duplicate-open"
      >
        <Trans>Open it</Trans>
      </a>
    </Notice>
  )
}

const maxPictures = MAX_BOOK_IMAGES

function reasonText(
  reason: LeftOutReason,
  n: number,
  imageBytesLeft: number,
  userPictureBytes: number,
  locale: string,
  size: (bytes: number) => string,
): MessageDescriptor {
  /** Each reason is a plural on the count, so a language can choose its noun's and verb's forms. */
  const count = countText(n, locale)
  switch (reason) {
    case 'remote':
      return msg`${plural(n, {
        one: `${count} from the web (Folio doesn’t fetch them)`,
        other: `${count} from the web (Folio doesn’t fetch them)`,
      })}`
    case 'large':
      return msg`${plural(n, {
        one: `${count} too large, even shrunk`,
        other: `${count} too large, even shrunk`,
      })}`
    case 'unreadable':
      return msg`${plural(n, {
        one: `${count} couldn’t be read`,
        other: `${count} couldn’t be read`,
      })}`
    case 'missing':
      return msg`${plural(n, {
        one: `${count} not in the file`,
        other: `${count} not in the file`,
      })}`
    case 'book':
      return msg`${plural(n, {
        one: `${count} past this book’s limit of ${maxPictures} pictures or 30 MB`,
        other: `${count} past this book’s limit of ${maxPictures} pictures or 30 MB`,
      })}`
    case 'room': {
      const left = size(imageBytesLeft)
      const room = size(userPictureBytes)
      return msg`${plural(n, {
        one: `${count} past the room left in your library (${left} of ${room})`,
        other: `${count} past the room left in your library (${left} of ${room})`,
      })}`
    }
  }
}

function PictureSummary({
  reading,
  plan,
  imageBytesLeft,
  userPictureBytes,
}: {
  reading: boolean
  plan: PicturePlan
  imageBytesLeft: number
  userPictureBytes: number
}) {
  const { t, i18n } = useLingui()
  if (reading)
    return (
      <p
        role="status"
        className="mt-1 flex items-center gap-2 text-[13.5px] text-muted"
        data-testid="import-pictures-reading"
      >
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        <Trans>Reading pictures…</Trans>
      </p>
    )
  const reasons = LEFT_OUT_REASONS.filter((r) => plan.leftOut[r] > 0)
  const leftOut = reasons.reduce((n, r) => n + plan.leftOut[r], 0)
  const pictures = plan.uploads.length
  const left = countText(leftOut, i18n.locale)
  return (
    <div className="mt-1 text-[13.5px] text-muted" data-testid="picture-summary">
      <p>
        {leftOut
          ? t`${plural(pictures, { one: '# picture', other: '# pictures' })} · ${left} left out`
          : t`${plural(pictures, { one: '# picture', other: '# pictures' })}`}
      </p>
      {leftOut > 0 && (
        <details className="mt-1">
          <summary
            className="cursor-pointer text-ink underline-offset-2 hover:underline"
            data-testid="import-pictures-why"
          >
            <Trans>Why?</Trans>
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {reasons.map((reason) => (
              <li key={reason}>
                {t(
                  reasonText(reason, plan.leftOut[reason], imageBytesLeft, userPictureBytes, i18n.locale, (bytes) =>
                    byteSize(i18n, bytes),
                  ),
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

const reviewField =
  'mt-2 w-full rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15 aria-[invalid=true]:border-red-500'

function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) {
      setUrl(null)
      return
    }
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

function useReviewCover(
  source: DraftBook['cover'],
  cover: ReviewCover | null,
  onCover: (cover: ReviewCover | null) => void,
) {
  const [problem, setProblem] = useState<MessageDescriptor | null>(null)
  const [drawing, setDrawing] = useState(false)
  const url = useObjectUrl(cover?.blob ?? null)

  useEffect(() => {
    if (!source) return
    let live = true
    const bytes = new Uint8Array(source.bytes)
    void drawCover(new Blob([bytes], { type: source.info.type })).then((drawn) => {
      if (!live) return
      if ('problem' in drawn)
        setProblem(msg`This file’s cover couldn’t be read. Choose an image or keep the generated cover.`)
      else onCover({ ...drawn, from: source.from })
    })
    return () => {
      live = false
    }
  }, [source, onCover])

  async function choose(file: File) {
    setDrawing(true)
    const drawn = await drawCover(file)
    setDrawing(false)
    if ('problem' in drawn) {
      setProblem(IMAGE_PROBLEMS[drawn.problem])
      return
    }
    setProblem(null)
    onCover({ ...drawn, from: 'upload' })
  }

  function clearCover() {
    setProblem(null)
    onCover(null)
  }

  return { url, drawing, problem, choose, clearCover }
}

export interface ReviewBook {
  title: string
  author: string
  details: DraftBook['details']
  cover: DraftBook['cover']
}

export function CoverAndDetails<T extends ReviewBook>({
  draft,
  busy,
  cover,
  badIsbn,
  onCover,
  onChange,
}: {
  draft: T
  busy: boolean
  cover: ReviewCover | null
  badIsbn: boolean
  onCover: (cover: ReviewCover | null) => void
  onChange: (draft: T) => void
}) {
  const { t, i18n } = useLingui()
  const { url, drawing, problem, choose, clearCover } = useReviewCover(draft.cover, cover, onCover)
  const details = draft.details
  const setDetails = (next: Partial<DraftBook['details']>) => onChange({ ...draft, details: { ...details, ...next } })

  const typed = countText((details.description ?? '').length, i18n.locale)
  const most = countText(DESCRIPTION_MAX, i18n.locale)
  return (
    <fieldset disabled={busy} className="space-y-5">
      <legend className="text-[16px] font-semibold text-ink">
        <h4>
          <Trans>Cover and details</Trans>
        </h4>
      </legend>
      <CoverChooser
        title={draft.title}
        author={draft.author}
        style={privateCover(draft.title)}
        cover={cover && url ? { src: url, width: cover.width, height: cover.height } : null}
        sourceText={t(coverSource(cover?.from ?? null))}
        onChoose={(file) => void choose(file)}
        onGenerated={clearCover}
        busy={drawing ? t`Reading the image…` : null}
        error={problem && t(problem)}
      />
      <div>
        <label htmlFor="review-description" className="block text-[14px] font-medium text-ink">
          <Trans>Description</Trans>
        </label>
        <textarea
          id="review-description"
          rows={5}
          maxLength={DESCRIPTION_MAX}
          value={details.description ?? ''}
          onChange={(e) => setDetails({ description: e.target.value })}
          aria-describedby="review-description-count"
          className={cn(reviewField, 'py-3 leading-relaxed')}
          data-testid="import-description"
        />
        <p
          id="review-description-count"
          className="mt-1 text-[13px] text-muted tabular"
          data-testid="import-description-count"
        >
          <Trans>
            {typed} of {most}
          </Trans>
        </p>
      </div>
      <PublicationFields details={details} badIsbn={badIsbn} onChange={setDetails} />
      <SeriesFields series={details.series} initialNumber={details.seriesNumber} onChange={setDetails} />
    </fieldset>
  )
}

function PublicationFields({
  details,
  badIsbn,
  onChange,
}: {
  details: DraftBook['details']
  badIsbn: boolean
  onChange: (next: Partial<DraftBook['details']>) => void
}) {
  const { t } = useLingui()
  return (
    <div className="grid gap-4 sm:grid-cols-[1fr_1fr_120px]">
      <div>
        <label htmlFor="review-isbn" className="block text-[14px] font-medium text-ink">
          <Trans>ISBN</Trans>
        </label>
        <input
          id="review-isbn"
          inputMode="numeric"
          maxLength={40}
          value={details.isbn ?? ''}
          onChange={(e) => onChange({ isbn: e.target.value })}
          aria-invalid={badIsbn || undefined}
          aria-describedby={badIsbn ? 'review-isbn-error' : undefined}
          className={cn(reviewField, 'h-12')}
          data-testid="import-isbn"
        />
        {badIsbn && (
          <p
            id="review-isbn-error"
            className="mt-1 text-[13px] text-red-700 dark:text-red-300"
            data-testid="import-isbn-error"
          >
            {t(BAD_ISBN)}
          </p>
        )}
      </div>
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Publisher</Trans>
        <input
          maxLength={PUBLISHER_MAX}
          value={details.publisher ?? ''}
          onChange={(e) => onChange({ publisher: e.target.value })}
          className={cn(reviewField, 'h-12')}
          data-testid="import-publisher"
        />
      </label>
      <label className="block text-[14px] font-medium text-ink">
        <Trans>Year</Trans>
        <input
          inputMode="numeric"
          maxLength={4}
          value={details.publishedYear ?? ''}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, 4)
            onChange({ publishedYear: digits ? Number(digits) : null })
          }}
          className={cn(reviewField, 'h-12')}
          data-testid="import-year"
        />
      </label>
    </div>
  )
}

function SeriesFields({
  series,
  initialNumber,
  onChange,
}: {
  series: string | null
  initialNumber: number | null
  onChange: (next: Partial<DraftBook['details']>) => void
}) {
  /** The number as typed, so "1." can be on its way to "1.5"; the draft holds what it parses to, or null. */
  const [seriesNumber, setSeriesNumber] = useState(initialNumber === null ? '' : seriesNumberText(initialNumber))
  const badSeriesNumber = seriesNumber.trim() !== '' && parseSeriesNumber(seriesNumber) === null
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-[1fr_100px]">
        <label className="block text-[14px] font-medium text-ink">
          <Trans>Series</Trans>
          <input
            maxLength={SERIES_MAX}
            value={series ?? ''}
            onChange={(e) => onChange({ series: e.target.value })}
            className={cn(reviewField, 'h-12')}
            data-testid="import-series"
          />
        </label>
        <div>
          <label htmlFor="review-series-number" className="block text-[14px] font-medium text-ink">
            <Trans>Number in series</Trans>
          </label>
          <input
            id="review-series-number"
            inputMode="decimal"
            maxLength={12}
            pattern={SERIES_NUMBER_PATTERN}
            value={seriesNumber}
            onChange={(e) => {
              setSeriesNumber(e.target.value)
              onChange({ seriesNumber: parseSeriesNumber(e.target.value) })
            }}
            aria-invalid={badSeriesNumber || undefined}
            aria-describedby={badSeriesNumber ? 'review-series-number-error' : undefined}
            className={cn(reviewField, 'h-12 w-[100px]')}
            data-testid="import-series-number"
          />
        </div>
      </div>
      {badSeriesNumber && (
        <p
          id="review-series-number-error"
          className="-mt-3 text-[13px] text-red-700 dark:text-red-300"
          data-testid="import-series-number-error"
        >
          <Trans>Write a number, such as 2 or 1.5.</Trans>
        </p>
      )}
    </>
  )
}

interface ChapterRowProps {
  index: number
  chapter: DraftChapter
  words: number
  previewing: boolean
  onRename: (title: string) => void
  onPreview: () => void
  onMerge: () => void
  onDrop: () => void
}

const rowButton =
  'inline-flex h-11 items-center gap-1.5 rounded-full border border-line px-3.5 text-[13.5px] text-ink transition hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line disabled:hover:text-ink'

function ChapterRow({ index, chapter, words, previewing, onRename, onPreview, onMerge, onDrop }: ChapterRowProps) {
  const chapterNumber = index + 1
  const id = `chapter-${chapterNumber}-title`
  return (
    <li
      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:px-4"
      data-testid="import-chapter"
      data-key={chapterNumber}
    >
      <span className="w-7 shrink-0 text-right text-[13px] text-subtle tabular" aria-hidden>
        {chapterNumber}
      </span>
      <div className="min-w-[180px] flex-1">
        <label htmlFor={id} className="sr-only">
          <Trans>Chapter {chapterNumber} title</Trans>
        </label>
        <input
          id={id}
          value={chapter.title}
          maxLength={300}
          onChange={(e) => onRename(e.target.value)}
          data-testid="import-chapter-title"
          data-key={chapterNumber}
          className="h-11 w-full rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
        />
      </div>
      <span
        className="w-[88px] shrink-0 text-[13px] text-muted tabular"
        data-testid="import-chapter-words"
        data-key={chapterNumber}
      >
        <Plural value={words} one="# word" other="# words" />
      </span>
      <div className="flex gap-1.5">
        <button
          type="button"
          className={cn(rowButton, previewing && 'border-accent text-accent')}
          onClick={onPreview}
          aria-pressed={previewing}
          data-testid="import-chapter-preview"
          data-key={chapterNumber}
        >
          <Eye className="size-4" aria-hidden />
          <Trans>
            Preview<span className="sr-only"> chapter {chapterNumber}</span>
          </Trans>
        </button>
        <button
          type="button"
          className={rowButton}
          onClick={onMerge}
          disabled={index === 0}
          data-testid="import-chapter-merge"
          data-key={chapterNumber}
        >
          <Merge className="size-4" aria-hidden />
          <Trans>
            Merge
            <span className="sr-only"> chapter {chapterNumber} into the one before</span>
          </Trans>
        </button>
        <button
          type="button"
          className={rowButton}
          onClick={onDrop}
          data-testid="import-chapter-drop"
          data-key={chapterNumber}
        >
          <Trash2 className="size-4" aria-hidden />
          <Trans>
            Drop<span className="sr-only"> chapter {chapterNumber}</span>
          </Trans>
        </button>
      </div>
    </li>
  )
}

function Preview({
  index,
  chapter,
  language,
  direction,
  context,
  onClose,
}: {
  index: number
  chapter: DraftChapter
  language: string
  direction: TextDirection
  context: RenderContext
  onClose: () => void
}) {
  const pages = useMemo(() => previewPages(chapter, context), [chapter, context])
  const [page, setPage] = useState(0)
  const shown = Math.min(page, Math.max(0, pages.length - 1))
  const chapterNumber = index + 1
  const pageNumber = shown + 1
  const pageCount = pages.length
  return (
    <section aria-labelledby="preview-title" className="rounded-xl border border-line bg-r-page p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-3">
        <h3 id="preview-title" className="text-[14px] font-medium text-ink" data-testid="import-preview-label">
          <Trans>
            Preview: chapter {chapterNumber}, page {pageNumber} of {pageCount}
          </Trans>
        </h3>
        <div className="flex gap-1.5">
          <button
            type="button"
            className={rowButton}
            disabled={shown === 0}
            onClick={() => setPage(shown - 1)}
            data-testid="import-preview-previous"
          >
            <ChevronLeft className="size-4" aria-hidden />
            <span className="sr-only">
              <Trans>Previous page</Trans>
            </span>
          </button>
          <button
            type="button"
            className={rowButton}
            disabled={shown >= pages.length - 1}
            onClick={() => setPage(shown + 1)}
            data-testid="import-preview-next"
          >
            <ChevronRight className="size-4" aria-hidden />
            <span className="sr-only">
              <Trans>Next page</Trans>
            </span>
          </button>
          <button type="button" className={rowButton} onClick={onClose} data-testid="import-preview-close">
            <Trans>Close preview</Trans>
          </button>
        </div>
      </div>
      <div
        data-tone="default"
        lang={language}
        dir={direction}
        className="prose-reader rounded-[3px] border border-r-line bg-r-paper px-5 pt-8 pb-10 sm:px-10"
      >
        {shown === 0 && (
          <div className="mb-8">
            <p className="eyebrow font-sans text-r-accent">
              <Trans>Chapter {chapterNumber}</Trans>
            </p>
            <p className="mt-3 text-[clamp(26px,1.5em,36px)] leading-[1.15] font-[number:calc(var(--reader-weight)+100)] text-r-ink">
              {chapter.title}
            </p>
            <div className="mt-6 h-[2px] w-16 bg-r-accent" aria-hidden />
          </div>
        )}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: rendered by import/render.ts from structured blocks, with every text escaped. */}
        <div dangerouslySetInnerHTML={{ __html: pages[shown] ?? '' }} />
      </div>
    </section>
  )
}
