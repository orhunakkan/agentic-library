import { type DrawnCover, drawCover as drawFileCover } from '~/client/features/book-details/cover-image'
import type { BookBlock, DraftBook, ImageBlock, PictureType } from '~/shared/import/blocks'
import {
  BOOK_ROOM,
  type ChapterProblem,
  LEFT_OUT_REASONS,
  type PictureState,
  planPictures,
  saveableChapters,
} from '~/shared/import/draft'
import { isBadIsbn } from '~/shared/import/isbn'
import { type DrawnPicture, drawPicture } from './picture-draw'
import { keptPictures, type PrivateBookDraft } from './private-book-save'

/** One of a book's pictures, drawn for upload, or why it couldn't be; the review adds a URL to show it by. */
export interface ReviewPicture {
  state: PictureState
  blob?: Blob
  url?: string
}

type DrawPicture = (bytes: Uint8Array, type: PictureType) => Promise<DrawnPicture>

/** What the author is saved as when the file names none: the review's author field is required, so the reader must fill it. */
export const UNKNOWN_AUTHOR = 'Unknown author'

/** A block that shows one of the book's pictures, not a figure kept only for its caption. */
export const isPicture = (block: BookBlock): block is ImageBlock => block.type === 'image' && block.image > 0

/** Draws each picture the chapters show, once, in the order they show them. */
export async function drawPictures(
  draft: Pick<DraftBook, 'chapters' | 'pictures'>,
  draw: DrawPicture = drawPicture,
  signal?: AbortSignal,
): Promise<Map<number, ReviewPicture>> {
  const wanted = new Set(draft.chapters.flatMap((c) => c.blocks.filter(isPicture).map((b) => b.image)))
  const drawn = new Map<number, ReviewPicture>()
  for (const pictureNumber of wanted) {
    signal?.throwIfAborted()
    const source = draft.pictures[pictureNumber - 1]
    if (!source || 'problem' in source) {
      drawn.set(pictureNumber, { state: { ok: false, problem: source?.problem ?? 'missing' } })
      continue
    }
    const result = await draw(source.bytes, source.type)
    if ('problem' in result) {
      drawn.set(pictureNumber, { state: { ok: false, problem: result.problem } })
      continue
    }
    const { blob, width, height } = result
    drawn.set(pictureNumber, { state: { ok: true, bytes: blob.size, width, height }, blob })
  }
  signal?.throwIfAborted()
  return drawn
}

export type PreparedDraft = { ok: true; draft: PrivateBookDraft; picturesLeftOut: number }

/**
 * Makes a book ready to save as it was read, without the review: what the reader would have fixed there is fixed
 * here. A blank author becomes "Unknown author", an ISBN the review would refuse is dropped, and a cover that can't
 * be drawn is left out, so the book gets the generated cover.
 */
export async function prepareDraft(
  draft: DraftBook,
  {
    imageBytesLeft,
    draw = drawPicture,
    drawCover = drawFileCover,
  }: { imageBytesLeft: number; draw?: DrawPicture; drawCover?: (source: Blob) => Promise<DrawnCover> },
): Promise<PreparedDraft | { ok: false; problem: ChapterProblem }> {
  const pictures = await drawPictures(draft, draw)
  const plan = planPictures(draft.chapters, (n) => pictures.get(n)?.state, BOOK_ROOM(imageBytesLeft))
  const saveable = saveableChapters(plan.chapters)
  if (!saveable.ok) return saveable
  const blobs = keptPictures(plan.uploads, (n) => pictures.get(n)?.blob)
  if (!blobs) throw new Error('a planned picture was not drawn')

  let cover: PrivateBookDraft['cover'] = null
  if (draft.cover) {
    const { bytes, info, from } = draft.cover
    const drawn = await drawCover(new Blob([new Uint8Array(bytes)], { type: info.type }))
    if (!('problem' in drawn)) cover = { blob: drawn.blob, from }
  }

  const { title, author, language, details } = draft
  return {
    ok: true,
    picturesLeftOut: LEFT_OUT_REASONS.reduce((n, reason) => n + plan.leftOut[reason], 0),
    draft: {
      book: {
        title,
        author: author.trim() || UNKNOWN_AUTHOR,
        language,
        ...details,
        isbn: isBadIsbn(details.isbn) ? null : details.isbn,
        pageProgression: draft.pageProgression ?? null,
        textDirection: draft.textDirection ?? null,
      },
      chapters: saveable.chapters,
      pictures: blobs,
      cover,
    },
  }
}
