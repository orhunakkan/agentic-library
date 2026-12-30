import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { uploadCover } from '~/client/features/book-details/details-client'
import { isAbort } from '~/client/lib/abort'
import { post } from '~/client/lib/post'
import { type AudioFileType, MAX_AUDIO_FILES, SNIFF_BYTES } from '~/shared/audiobooks/limits'
import {
  CLIP_BATCH,
  MAX_OVERLAY_CLIPS,
  OVERLAY_REQUEST_BYTES,
  type OverlayClipInput,
  type OverlayRequest,
} from '~/shared/audiobooks/overlay'
import { sniffAudio } from '~/shared/audiobooks/sniff'
import type { BookDetails } from '~/shared/import/details'
import type { EpubOverlay } from '~/shared/import/epub'
import { seriesForUpload } from '~/shared/import/series'
import type { InstanceLimits } from '~/shared/limits/limits'
import {
  type AudiobookStart,
  finishAudiobook,
  type Result,
  sendChunk,
  startAudiobook,
} from '../audiobook-import/audiobook-client'
import {
  type AudiobookProblem,
  problem,
  problemText,
  READ_REASONS,
  type SizeText,
} from '../audiobook-import/audiobook-problems'
import {
  type AudiobookDraft,
  AudiobookReadError,
  type ReadOptions,
  readAudiobook,
} from '../audiobook-import/read-audiobook'
import { type UploadResult, uploadAll } from '../audiobook-import/upload'
import type { ReviewCover } from './BookImporter'
import { discardUpload } from './import-client'
import { pickRefusal } from './pick'
import type { CoverFrom } from './private-book-save'

/** Why a narration isn't imported: a message, or an audiobook problem, which the page words with its sizes. */
export type NarrationReason = MessageDescriptor | AudiobookProblem

/** A reason in the page's language; `size` writes a size as the page does, and `locale` a count. */
export const narrationReason = (reason: NarrationReason, size: SizeText, locale: string): MessageDescriptor =>
  'code' in reason ? problemText(reason, size, locale) : reason

/** What becomes of a narrated EPUB's narration: imported, left out as the server takes no audiobooks, or refused. */
export type NarrationCheck = { kind: 'ready' } | { kind: 'off' } | { kind: 'refused'; reason: NarrationReason }

export interface NarrationContext {
  audiobooks: boolean
  audioBytesUsed: number
  bookCount: number
  limits: InstanceLimits
  /** The page's locale, which a refusal's counts are written for. */
  locale: string
}

const COMPRESSED = msg`Its audio files are compressed inside the EPUB.`
const clips = MAX_OVERLAY_CLIPS
/** A plural with only `other`, so the number is written as the page's locale writes numbers. */
const TOO_MANY_CLIPS = msg`It has more than ${plural(clips, { other: '# narrated sentences' })}.`

const refused = (reason: NarrationReason): NarrationCheck => ({ kind: 'refused', reason })

/**
 * Whether a narrated EPUB's audio can be imported as an audiobook, checked before saving as `readAudiobook` checks an
 * audiobook's files: stored in the EPUB, all MP3 or all MP4 by their first bytes, within one audiobook's size and
 * the reader's room for audio, with room in the library for two books, and no more clips than an audiobook keeps.
 */
export async function checkNarration(overlay: EpubOverlay, context: NarrationContext): Promise<NarrationCheck> {
  if (!context.audiobooks) return { kind: 'off' }
  const { limits, audioBytesUsed } = context
  const bytes = overlay.audio.reduce((n, a) => n + a.bytes, 0)
  const blobs = overlay.audio.map((a) => a.entry.blob())
  if (blobs.some((blob) => blob === null)) return refused(COMPRESSED)
  if (overlay.audio.length > MAX_AUDIO_FILES) return refused(problem('files'))
  if (bytes > limits.audiobookBytes) return refused({ code: 'large', max: limits.audiobookBytes })
  if (audioBytesUsed + bytes > limits.userAudioBytes) return refused({ code: 'room', max: limits.userAudioBytes })
  const books = pickRefusal('book', context.bookCount, limits.books, context.locale, 2)
  if (books) return refused(books)
  if (overlay.clips.length > MAX_OVERLAY_CLIPS) return refused(TOO_MANY_CLIPS)
  const kinds = new Set<AudioFileType>()
  for (const blob of blobs as Blob[]) {
    const sniffed = sniffAudio(new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer()))
    if (typeof sniffed === 'object') return refused({ code: 'type', type: sniffed.other })
    if (sniffed !== 'mp3' && sniffed !== 'mp4') return refused(problem(sniffed === 'aax' ? 'aax' : 'drm'))
    kinds.add(sniffed)
  }
  return kinds.size > 1 ? refused(msg`Its audio files aren’t all MP3 or all MP4.`) : { kind: 'ready' }
}

/**
 * The review's note on a narrated EPUB: how long its narration is (`length`, as the page writes it), and what becomes
 * of it; `translate`, `size` and `locale` say a refusal's reason in the page's language.
 */
export function narrationText(
  length: string,
  check: NarrationCheck,
  translate: (message: MessageDescriptor) => string,
  size: SizeText,
  locale: string,
): MessageDescriptor {
  if (check.kind === 'ready')
    return msg`Narrated: ${length}. The audio is imported as an audiobook paired with this book, and the sentence being read is marked as it plays.`
  if (check.kind === 'off')
    return msg`Narrated: ${length}. Audiobooks aren’t turned on for this server, so the narration will be left out.`
  const reason = translate(narrationReason(check.reason, size, locale))
  return msg`Narrated: ${length}. The narration will be left out: ${reason}`
}

const typeOf = (name: string) => (/\.mp3$/i.test(name) ? 'audio/mpeg' : 'audio/mp4')

/**
 * The EPUB's audio entries as files to read and upload, each the slice of the EPUB's file it is stored in, so nothing
 * is copied into memory. An entry compressed in the EPUB has no slice, and is left out.
 */
export function audioFiles(overlay: EpubOverlay): File[] {
  return overlay.audio.flatMap(({ path, entry }) => {
    const blob = entry.blob()
    const name = path.slice(path.lastIndexOf('/') + 1)
    return blob ? [new File([blob], name, { type: typeOf(name) })] : []
  })
}

/** Room left in a request for what surrounds the clips: `{"intent":"clips","from":49999,"clips":[…]}`. */
const ENVELOPE_BYTES = 64

/**
 * The clips as the server takes them, each with the number its audio file got in the audiobook (`fileNumbers`, by
 * the overlay's audio index), in batches of at most `CLIP_BATCH` within the request's size.
 */
export function clipBatches(
  clips: EpubOverlay['clips'],
  fileNumbers: readonly number[],
  maxBytes = OVERLAY_REQUEST_BYTES,
): OverlayClipInput[][] {
  const encoder = new TextEncoder()
  const batches: OverlayClipInput[][] = []
  let batch: OverlayClipInput[] = []
  let size = ENVELOPE_BYTES
  for (const clip of clips) {
    const input = { text: clip.text, file: fileNumbers[clip.audio] ?? 0, beginMs: clip.beginMs, endMs: clip.endMs }
    const bytes = encoder.encode(JSON.stringify(input)).length + 1
    if (batch.length && (batch.length === CLIP_BATCH || size + bytes > maxBytes)) {
      batches.push(batch)
      batch = []
      size = ENVELOPE_BYTES
    }
    batch.push(input)
    size += bytes
  }
  if (batch.length) batches.push(batch)
  return batches
}

export type ClipsAnswer = 'ok' | 'quota' | 'failed'

async function overlayAnswer(id: string, body: OverlayRequest): Promise<{ status: number; body: unknown } | null> {
  try {
    const response = await post(`/account/books/${encodeURIComponent(id)}/overlay`, body)
    return { status: response.status, body: await response.json().catch(() => null) }
  } catch {
    return null
  }
}

/** Sends a batch of the audiobook's clips, `from` being the first one's number. */
export async function sendClips(id: string, from: number, clips: OverlayClipInput[]): Promise<ClipsAnswer> {
  const answer = await overlayAnswer(id, { intent: 'clips', from, clips })
  if (answer?.status === 200) return 'ok'
  const error = answer?.body && typeof answer.body === 'object' && 'error' in answer.body ? answer.body.error : null
  return answer?.status === 409 && error === 'quota' ? 'quota' : 'failed'
}

/** Asks the server to find the audiobook's clips in the ebook, pairing the two: how many were found, or null. */
export async function matchNarration(id: string, ebook: string): Promise<{ matched: number; total: number } | null> {
  const answer = await overlayAnswer(id, { intent: 'match', ebook })
  const body = answer?.status === 200 ? answer.body : null
  if (!body || typeof body !== 'object' || !('matched' in body) || !('total' in body)) return null
  const { matched, total } = body
  return typeof matched === 'number' && typeof total === 'number' ? { matched, total } : null
}

export interface NarrationSteps {
  read: (files: File[], options: ReadOptions) => Promise<AudiobookDraft>
  start: (start: AudiobookStart) => Promise<Result<{ id: string }>>
  cover: (id: string, blob: Blob, from: CoverFrom) => Promise<unknown>
  upload: (
    id: string,
    files: readonly Blob[],
    signal: AbortSignal,
    onProgress: (bytes: number) => void,
  ) => Promise<UploadResult>
  finish: (id: string) => Promise<Result<true>>
  discard: (id: string) => void
  clips: (id: string, from: number, clips: OverlayClipInput[]) => Promise<ClipsAnswer>
  match: (id: string, ebook: string) => Promise<{ matched: number; total: number } | null>
}

export const NARRATION_STEPS: NarrationSteps = {
  read: readAudiobook,
  start: startAudiobook,
  cover: uploadCover,
  upload: (id, files, signal, onProgress) =>
    uploadAll(files, [], (n, offset, bytes, chunkSignal) => sendChunk(id, n, offset, bytes, chunkSignal), {
      signal,
      onProgress,
    }),
  finish: finishAudiobook,
  discard: discardUpload,
  clips: sendClips,
  match: matchNarration,
}

export interface NarrationInput {
  ebookId: string
  overlay: EpubOverlay
  /** The book as it was saved: the audiobook takes its details. */
  book: { title: string; author: string; language: string; details: BookDetails }
  cover: ReviewCover | null
  audioBytesUsed: number
  limits: InstanceLimits
}

export type NarrationProgress =
  | { step: 'reading'; done: number; total: number }
  | { step: 'uploading'; sent: number; total: number }
  | { step: 'checking' }
  | { step: 'placing' }

export type NarrationResult =
  | { ok: true; audiobookId: string; matched: number; total: number }
  | { ok: false; reason: NarrationReason }

/** Why the narration wasn't imported, for a problem met while reading, starting, uploading or finishing it. */
function reasonOf(found: AudiobookProblem): NarrationReason {
  if (found.code === 'stopped' || found.code === 'interrupted') return msg`The upload stopped before it finished.`
  return found
}

/** Reads an EPUB's audio entries into an audiobook draft, rethrowing abort and mapping read errors to a reason. */
async function readNarrationDraft({
  files,
  audioBytesUsed,
  limits,
  read,
  onProgress,
  signal,
}: {
  files: File[]
  audioBytesUsed: number
  limits: InstanceLimits
  read: NarrationSteps['read']
  onProgress: (progress: NarrationProgress) => void
  signal: AbortSignal
}): Promise<{ ok: true; draft: AudiobookDraft } | { ok: false; reason: NarrationReason }> {
  onProgress({ step: 'reading', done: 0, total: files.length })
  try {
    const draft = await read(files, {
      audioBytesUsed,
      limits,
      keepOrder: true,
      signal,
      onProgress: (done, total) => onProgress({ step: 'reading', done, total }),
    })
    return { ok: true, draft }
  } catch (error) {
    if (isAbort(error)) throw error
    const found = error instanceof AudiobookReadError ? error.problem : null
    return { ok: false, reason: reasonOf(found ?? { code: 'unreadable', reason: READ_REASONS.unknown }) }
  }
}

/** Sends all narration clips in size-bounded batches; returns the refusal reason on failure, or null on success. */
async function sendAllClips({
  id,
  overlay,
  files,
  draftFiles,
  sendBatch,
}: {
  id: string
  overlay: EpubOverlay
  files: readonly File[]
  draftFiles: readonly File[]
  sendBatch: NarrationSteps['clips']
}): Promise<NarrationReason | null> {
  const fileNumbers = files.map((file) => draftFiles.indexOf(file) + 1)
  let from = 0
  for (const batch of clipBatches(overlay.clips, fileNumbers)) {
    const sent = await sendBatch(id, from, batch)
    if (sent !== 'ok') return sent === 'quota' ? TOO_MANY_CLIPS : msg`Folio couldn’t save the timing of its sentences.`
    from += batch.length
  }
  return null
}

/**
 * Imports a narrated EPUB's narration after its ebook was saved: reads the audio files from the EPUB in its order,
 * starts an audiobook with the book's details, the EPUB's narrator (or the audio's) and its cover, uploads and
 * finishes it, sends the clips in batches, then has the server find them in the ebook, pairing the two. If a step
 * fails, an audiobook it started is discarded, and the reason answered; the ebook stays either way.
 */
export async function importNarration(
  input: NarrationInput,
  steps: NarrationSteps,
  onProgress: (progress: NarrationProgress) => void,
  signal: AbortSignal = new AbortController().signal,
): Promise<NarrationResult> {
  const { overlay, book } = input
  const files = audioFiles(overlay)
  if (files.length !== overlay.audio.length || !files.length) return { ok: false, reason: COMPRESSED }

  const read = await readNarrationDraft({
    files,
    audioBytesUsed: input.audioBytesUsed,
    limits: input.limits,
    read: steps.read,
    onProgress,
    signal,
  })
  if (!read.ok) return read
  const { draft } = read

  const { description, isbn, publisher, publishedYear } = book.details
  const started = await steps.start({
    title: book.title.trim(),
    author: book.author.trim(),
    narrator: (overlay.narrator ?? draft.narrator).trim().slice(0, 200) || null,
    language: book.language.trim(),
    details: { description, isbn, publisher, publishedYear, ...seriesForUpload(book.details) },
    files: draft.files.map((f) => ({ type: draft.type, bytes: f.size })),
    chapters: draft.chapters.map((c, i) => ({ ...c, title: c.title.trim() || `Chapter ${i + 1}` })),
    cover: input.cover !== null,
  })
  if (!started.ok) return { ok: false, reason: reasonOf(started.problem) }
  const id = started.value.id
  const failed = (reason: NarrationReason): NarrationResult => {
    steps.discard(id)
    return { ok: false, reason }
  }

  try {
    /** The cover is extra: an audiobook whose cover was refused keeps the drawn one, as the ebook does. */
    if (input.cover) await steps.cover(id, input.cover.blob, input.cover.from).catch(() => null)
    const total = draft.bytes
    onProgress({ step: 'uploading', sent: 0, total })
    const uploaded = await steps.upload(id, draft.files, signal, (sent) =>
      onProgress({ step: 'uploading', sent, total }),
    )
    if (!uploaded.ok) return failed(reasonOf(uploaded.problem))
    onProgress({ step: 'checking' })
    const finished = await steps.finish(id)
    if (!finished.ok) return failed(reasonOf(finished.problem))

    onProgress({ step: 'placing' })
    const clipFailure = await sendAllClips({
      id,
      overlay,
      files,
      draftFiles: draft.files,
      sendBatch: steps.clips,
    })
    if (clipFailure) return failed(clipFailure)
    const matched = await steps.match(id, input.ebookId)
    if (!matched) return failed(msg`Folio couldn’t pair it with the book.`)
    return { ok: true, audiobookId: id, ...matched }
  } catch (error) {
    steps.discard(id)
    throw error
  }
}
