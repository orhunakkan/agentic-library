import type { UploadProblem } from '~/client/features/book-details/details-client'
import type { CoverSource, LookupSource } from '~/shared/content/private-book'
import type { DraftChapter } from '~/shared/import/blocks'
import { type FilledField, missingDetails } from '~/shared/import/details'
import { chapterRequest, chapterTargets } from '~/shared/import/draft'
import { seriesForUpload } from '~/shared/import/series'
import { type KoreaderLinkBody, type KoreaderSource, linkBody } from '~/shared/koreader/source'
import type { BookStart, ImportProblem, PictureProblem, Refusal } from './import-client'

export type CoverFrom = Exclude<CoverSource, LookupSource>

export type CoverRefusal = 'type' | 'small' | 'unavailable'

export function refusalOf(problem: UploadProblem): CoverRefusal {
  if (problem === 'small') return 'small'
  return problem === 'unreadable' ? 'type' : 'unavailable'
}

export interface PrivateBookDraft {
  book: Omit<BookStart, 'chapterCount' | 'images'>
  chapters: readonly DraftChapter[]
  pictures: readonly Blob[]
  cover?: { blob: Blob; from: CoverFrom } | null
  /** The EPUB or PDF the book was read from, so KOReader can find it once it is saved. */
  koreader?: KoreaderSource | null
  /** Whether the reader has new books looked up by title and author. */
  titleLookup: boolean
}

type Step<P extends string> = Promise<{ ok: true } | Refusal<P>>

export interface PrivateBookSteps<R extends { ok: false }> {
  start(book: BookStart): Promise<{ ok: true; value: { id: string } } | R>
  uploadCover?(id: string, blob: Blob, from: CoverFrom): Step<UploadProblem>
  uploadPicture(id: string, pictureNumber: number, blob: Blob): Step<PictureProblem>
  uploadChapter(id: string, position: number, body: string): Step<ImportProblem>
  finish(id: string): Step<ImportProblem>
  discard(id: string): void
  /** Links the saved book to its file for KOReader; answers whether it was linked. */
  linkFile?(id: string, body: KoreaderLinkBody): Promise<boolean>
  /** Looks the saved book up, to fill in the details it lacks or to find a match to confirm. */
  fillDetails?(id: string): Promise<FillAnswer>
}

/** What a saved book's lookup came to: the details filled in, and whether a match waits for the reader to confirm. */
export interface FillAnswer {
  filled: FilledField[]
  offered: boolean
}

export interface SaveProgress {
  stage: 'cover' | 'pictures' | 'chapters' | 'details'
  done: number
  total: number
}

export type PrivateBookResult<R> =
  | { ok: true; id: string; coverRefusal?: CoverRefusal; filled?: FilledField[]; offered?: true }
  | { ok: false; at: 'start'; refused: R }
  | { ok: false; at: 'picture'; problem: PictureProblem; max?: number }
  | { ok: false; at: 'chapter' | 'finish'; problem: ImportProblem; max?: number }

export function keptPictures(
  uploads: readonly number[],
  blobOf: (pictureNumber: number) => Blob | undefined,
): Blob[] | null {
  const blobs = uploads.map(blobOf)
  return blobs.every((b) => b !== undefined) ? blobs : null
}

const trimmed = (value: string | null) => value?.trim() || null

/**
 * Whether to ask the server to look a saved book up: it lacks a detail, and has an ISBN or a title the reader lets Folio
 * look up.
 */
export const wantsLookup = (
  book: Pick<BookStart, 'isbn' | 'description' | 'publisher' | 'publishedYear' | 'series'>,
  hasCover: boolean,
  titleLookup: boolean,
): boolean => (book.isbn !== null || titleLookup) && missingDetails({ ...book, hasCover }).length > 0

const AT_ONCE = 2

type Failure = Extract<PrivateBookResult<never>, { at: 'picture' | 'chapter' | 'finish' }>

class Stop extends Error {
  constructor(readonly failure: Failure) {
    super(failure.at)
  }
}

async function must<P extends string>(step: Step<P>, failure: (problem: P) => Failure): Promise<void> {
  const answer = await step
  if (!answer.ok)
    throw new Stop(answer.max === undefined ? failure(answer.problem) : { ...failure(answer.problem), max: answer.max })
}

/** The progress a save reports before it sends anything: at the first of the cover, pictures and chapters it has. */
function firstProgress({ cover, pictures, chapters }: PrivateBookDraft): SaveProgress {
  if (cover) return { stage: 'cover', done: 0, total: 1 }
  if (pictures.length) return { stage: 'pictures', done: 0, total: pictures.length }
  return { stage: 'chapters', done: 0, total: chapters.length }
}

/** Uploads up to `AT_ONCE` pictures in parallel, stopping on the first failure and rethrowing it. */
async function uploadPictures<R extends { ok: false }>(
  id: string,
  pictures: readonly Blob[],
  steps: Pick<PrivateBookSteps<R>, 'uploadPicture'>,
  onProgress: (progress: SaveProgress) => void,
): Promise<void> {
  if (!pictures.length) return
  let next = 0
  let uploaded = 0
  const failures: unknown[] = []
  const worker = async () => {
    while (next < pictures.length && failures.length === 0) {
      const pictureNumber = ++next
      try {
        await must(steps.uploadPicture(id, pictureNumber, pictures[pictureNumber - 1] as Blob), (problem) => ({
          ok: false,
          at: 'picture',
          problem,
        }))
        if (failures.length === 0) onProgress({ stage: 'pictures', done: ++uploaded, total: pictures.length })
      } catch (error) {
        failures.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, pictures.length) }, worker))
  if (failures.length > 0) throw failures[0]
}

/** Uploads the optional cover; returns a refusal code if it could not be saved, or undefined on success. */
async function uploadOptionalCover<R extends { ok: false }>(
  id: string,
  cover: PrivateBookDraft['cover'],
  steps: Pick<PrivateBookSteps<R>, 'uploadCover'>,
): Promise<CoverRefusal | undefined> {
  if (!cover || !steps.uploadCover) return undefined
  const saved = await steps.uploadCover(id, cover.blob, cover.from).catch(() => null)
  if (saved?.ok) return undefined
  return saved ? refusalOf(saved.problem) : 'unavailable'
}

/** Uploads every chapter in order, reporting progress after each one. */
async function uploadChapters<R extends { ok: false }>(
  id: string,
  chapters: readonly DraftChapter[],
  steps: Pick<PrivateBookSteps<R>, 'uploadChapter'>,
  onProgress: (progress: SaveProgress) => void,
): Promise<void> {
  const targets = chapterTargets(chapters)
  for (const [i, chapter] of chapters.entries()) {
    await must(steps.uploadChapter(id, i, chapterRequest(chapter, targets)), (problem) => ({
      ok: false,
      at: 'chapter',
      problem,
    }))
    onProgress({ stage: 'chapters', done: i + 1, total: chapters.length })
  }
}

export async function savePrivateBook<R extends { ok: false }>(
  draft: PrivateBookDraft,
  steps: PrivateBookSteps<R>,
  onProgress: (progress: SaveProgress) => void = () => {},
): Promise<PrivateBookResult<R>> {
  const { book, chapters, pictures, cover } = draft
  const first = firstProgress(draft)
  const begin = (stage: SaveProgress['stage'], total: number) => {
    if (stage !== first.stage) onProgress({ stage, done: 0, total })
  }
  onProgress(first)

  const sent = {
    ...book,
    description: trimmed(book.description),
    isbn: trimmed(book.isbn),
    publisher: trimmed(book.publisher),
    ...seriesForUpload(book),
  }
  const started = await steps.start({
    ...sent,
    chapterCount: chapters.length,
    images: { count: pictures.length, bytes: pictures.reduce((sum, p) => sum + p.size, 0) },
  })
  if (!started.ok) return { ok: false, at: 'start', refused: started }
  const { id } = started.value

  const coverRefusal = await uploadOptionalCover(id, cover, steps)

  let at: Failure['at'] = 'picture'
  try {
    if (pictures.length) begin('pictures', pictures.length)
    await uploadPictures(id, pictures, steps, onProgress)

    at = 'chapter'
    begin('chapters', chapters.length)
    await uploadChapters(id, chapters, steps, onProgress)

    at = 'finish'
    await must(steps.finish(id), (problem) => ({ ok: false, at: 'finish', problem }))
  } catch (error) {
    steps.discard(id)
    return error instanceof Stop ? error.failure : { ok: false, at, problem: 'failed' }
  }
  if (draft.koreader && steps.linkFile) await steps.linkFile(id, linkBody(draft.koreader, chapters)).catch(() => false)

  let looked: FillAnswer | null = null
  const hasCover = Boolean(cover) && !coverRefusal
  if (steps.fillDetails && wantsLookup(sent, hasCover, draft.titleLookup)) {
    begin('details', 1)
    looked = await steps.fillDetails(id).catch(() => null)
  }
  return {
    ok: true,
    id,
    ...(coverRefusal ? { coverRefusal } : {}),
    ...(looked?.filled.length ? { filled: looked.filled } : {}),
    ...(looked?.offered ? { offered: true } : {}),
  }
}
