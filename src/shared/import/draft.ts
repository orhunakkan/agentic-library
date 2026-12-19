import { importDirection } from '../content/direction.ts'
import { isObject } from '../lib/json-shape.ts'
import type { BookBlock, DraftBook, DraftChapter, SourceProblem } from './blocks.ts'
import { chapterWords } from './detect.ts'
import { loadMammoth, type MammothLoader, readDocx } from './docx.ts'
import { type EpubOverlay, readEpub } from './epub.ts'
import { readFb2 } from './fb2.ts'
import { readHtmlFile } from './html-file.ts'
import {
  MAX_BOOK_IMAGE_BYTES,
  MAX_BOOK_IMAGES,
  MAX_CHAPTER_BLOCKS,
  MAX_CHAPTER_REQUEST_BYTES,
  MAX_CHAPTERS,
  MAX_SOURCE_BYTES,
  MB,
} from './limits.ts'
import { readMarkdownFile, readMarkdownZip } from './markdown.ts'
import { loadTemml, type MathsLoader } from './markdown-maths.ts'
import { paginate } from './paginate.ts'
import { NO_PICTURES, type RenderContext, renderBlocks } from './render.ts'
import { readTextFile } from './text.ts'
import { openZipBlob, ZipError } from './zip.ts'

/**
 * Why a file couldn't be read, as a code the browser words in the reader's language. An `unreadable` reason is the
 * reading library's own, in English.
 */
export type ImportFileProblem =
  | { code: 'unknown-file' }
  | { code: 'too-large'; megabytes: number }
  | { code: 'epub-too-large'; megabytes: number }
  | { code: 'zip64' }
  | { code: 'no-text' }
  | { code: 'unreadable'; reason: string }
  | { code: 'drm' }
  | { code: 'pdf-scanned' }
  | { code: 'pdf-password' }
  | { code: 'pdf-too-long'; pages: number }
  | { code: 'pdf-closed' }

/** A file the importer can't read: `message` says why in English, for scripts and logs; `problem` says it as a code. */
export class ImportError extends Error {
  name = 'ImportError'
  readonly problem: ImportFileProblem

  /** The field is set here, not declared in the parameters, as Node's type stripping can't load that. */
  constructor(message: string, problem: ImportFileProblem) {
    super(message)
    this.problem = problem
  }
}

export type SourceKind = 'epub' | 'pdf' | 'markdown' | 'zip' | 'text' | 'html' | 'docx' | 'fb2' | 'mobi'

export function sourceKind(fileName: string): SourceKind | null {
  if (/\.epub$/i.test(fileName)) return 'epub'
  if (/\.pdf$/i.test(fileName)) return 'pdf'
  if (/\.(md|markdown)$/i.test(fileName)) return 'markdown'
  if (/\.fb2(\.zip)?$/i.test(fileName)) return 'fb2'
  if (/\.zip$/i.test(fileName)) return 'zip'
  if (/\.txt$/i.test(fileName)) return 'text'
  if (/\.(html?|xhtml)$/i.test(fileName)) return 'html'
  if (/\.docx$/i.test(fileName)) return 'docx'
  if (/\.(mobi|azw3|azw)$/i.test(fileName)) return 'mobi'
  return null
}

/** What a reader is told about a file the importer doesn't read. */
export const UNKNOWN_FILE_TEXT =
  'Choose an EPUB, PDF, Markdown, text, HTML, Word, FictionBook or Kindle (MOBI, AZW3) file.'

/** A reader's failure as the importer tells it, ended with a full stop unless the reader's message ends a sentence. */
export const unreadable = (message: string) =>
  new ImportError(`This file couldn’t be read: ${message}${/[.?!]$/.test(message) ? '' : '.'}`, {
    code: 'unreadable',
    reason: message,
  })

/**
 * `maths` loads the TeX converter for Markdown maths, and is only called for a book with maths in it; `mammoth` loads
 * the Word converter, and is only called for a Word document.
 */
export async function openBook(
  fileName: string,
  bytes: Uint8Array,
  { maths = loadTemml, mammoth = loadMammoth }: { maths?: MathsLoader; mammoth?: MammothLoader } = {},
): Promise<DraftBook> {
  const kind = sourceKind(fileName)
  if (!kind) throw new ImportError(UNKNOWN_FILE_TEXT, { code: 'unknown-file' })
  if (kind === 'pdf') throw new Error('openBook does not read PDFs; the browser opens them with pdf-open.ts')
  if (kind === 'mobi') throw new Error('openBook does not read Kindle books; the browser opens them with mobi-open.ts')
  if (bytes.length > MAX_SOURCE_BYTES)
    throw new ImportError(`The file is larger than ${MAX_SOURCE_BYTES / MB} MB.`, {
      code: 'too-large',
      megabytes: MAX_SOURCE_BYTES / MB,
    })
  let book: DraftBook
  try {
    book = await readSource(kind, bytes, fileName, { maths, mammoth })
  } catch (error) {
    const { message } = error as Error
    throw unreadable(message)
  }
  return finishDraft(book)
}

/** An EPUB's audio, as narrated EPUBs store it: kept out of the source size, held to the audiobook limits instead. */
const AUDIO_ENTRY = /\.(mp3|m4a|m4b|mp4|aac|opus|ogg|oga|flac|wav)$/i

const megabytes = (bytes: number) => (bytes / MB).toLocaleString('en-GB')

function epubTooLargeError(maxSourceBytes: number, narration: number): ImportError {
  if (narration) {
    return new ImportError(`This EPUB is larger than ${megabytes(maxSourceBytes)} MB, not counting its narration.`, {
      code: 'epub-too-large',
      megabytes: maxSourceBytes / MB,
    })
  }
  return new ImportError(`The file is larger than ${megabytes(maxSourceBytes)} MB.`, {
    code: 'too-large',
    megabytes: maxSourceBytes / MB,
  })
}

async function storedAudioBytes(file: File): Promise<number> {
  let total = 0
  for (const entry of (await openZipBlob(file)).values()) {
    if (AUDIO_ENTRY.test(entry.name) && entry.blob()) total += entry.size
  }
  return total
}

/**
 * Reads an EPUB from its file by slices, as `openBook` reads one from its bytes, with its narration if it has one. The
 * file is held to `maxSourceBytes` without its narration's stored audio, which stays on disk until it is uploaded:
 * first, before reading, without every stored entry named like audio, then exactly, without the narration's own.
 */
export async function openEpub(
  file: File,
  { maxSourceBytes = MAX_SOURCE_BYTES }: { maxSourceBytes?: number } = {},
): Promise<{ draft: DraftBook; overlay: EpubOverlay | null }> {
  try {
    const audio = await storedAudioBytes(file)
    if (file.size - audio > maxSourceBytes) throw epubTooLargeError(maxSourceBytes, audio)
    const { overlay, ...book } = await readEpub(file, { fileName: file.name })
    const narration = overlay?.audio.reduce((total, track) => total + (track.entry.blob() ? track.bytes : 0), 0) ?? 0
    if (file.size - narration > maxSourceBytes) throw epubTooLargeError(maxSourceBytes, narration)
    return { draft: finishDraft(book), overlay }
  } catch (error) {
    if (error instanceof ImportError) throw error
    const { message } = error as Error
    if (error instanceof ZipError && /ZIP64/.test(message))
      throw new ImportError('This EPUB is too large to read (over 4 GB).', { code: 'zip64' })
    throw unreadable(message)
  }
}

export function finishDraft(book: DraftBook): DraftBook {
  const { title, author, language, details, cover, pictures } = book
  const chapters = splitOversized(book.chapters)
  if (!chapters.length) throw new ImportError('No text was found in this file.', { code: 'no-text' })
  const pageProgression = book.pageProgression ?? null
  const textDirection = importDirection({ language, chapters, pageProgression })
  const finished = { title, author, language, details, cover, chapters, pictures, pageProgression, textDirection }
  return book.spine ? { ...finished, spine: book.spine } : finished
}

async function readSource(
  kind: Exclude<SourceKind, 'pdf' | 'mobi'>,
  bytes: Uint8Array,
  fileName: string,
  { maths, mammoth }: { maths: MathsLoader; mammoth: MammothLoader },
): Promise<DraftBook> {
  switch (kind) {
    case 'epub':
      return readEpub(bytes, { fileName })
    case 'zip':
      return readMarkdownZip(bytes, fileName, { maths })
    case 'markdown':
      return readMarkdownFile(new TextDecoder('utf-8').decode(bytes), fileName, { maths })
    case 'text':
      return readTextFile(bytes, fileName)
    case 'html':
      return readHtmlFile(bytes, fileName)
    case 'docx':
      return readDocx(bytes, fileName, { mammoth })
    case 'fb2':
      return readFb2(bytes, fileName)
  }
}

export const renameChapter = (chapters: readonly DraftChapter[], index: number, title: string): DraftChapter[] =>
  chapters.map((c, i) => (i === index ? { ...c, title } : c))

export const dropChapter = (chapters: readonly DraftChapter[], index: number): DraftChapter[] =>
  chapters.filter((_, i) => i !== index)

export function mergeIntoPrevious(chapters: readonly DraftChapter[], index: number): DraftChapter[] {
  const previous = chapters[index - 1]
  const chapter = chapters[index]
  if (!previous || !chapter) return [...chapters]
  const heading: BookBlock[] = chapter.title.trim()
    ? [{ type: 'heading', level: 3, runs: [{ text: chapter.title.trim() }] }]
    : []
  const merged: DraftChapter = { title: previous.title, blocks: [...previous.blocks, ...heading, ...chapter.blocks] }
  const anchors = [...(previous.anchors ?? []), ...(chapter.anchors ?? [])]
  if (anchors.length) merged.anchors = anchors
  return [...chapters.slice(0, index - 1), merged, ...chapters.slice(index + 1)]
}

/** The place, from 1, of the chapter each source file starts in, as the chapters will be saved. */
export function chapterTargets(chapters: readonly DraftChapter[]): Map<string, number> {
  return new Map(chapters.flatMap((c, i) => (c.anchors ?? []).map((key): [string, number] => [key, i + 1])))
}

/**
 * The chapter as the server takes it. A link to a file becomes the place of its chapter in `targets`, and a link to a
 * file no saved chapter starts keeps only its text.
 */
export function chapterRequest(chapter: DraftChapter, targets: ReadonlyMap<string, number> = new Map()): string {
  return JSON.stringify({ title: chapter.title.trim(), blocks: chapter.blocks }, (_, value: unknown) => {
    if (!isObject(value) || typeof value.link !== 'string') return value
    const { link, ...run } = value
    const chapterNumber = targets.get(link)
    return chapterNumber === undefined ? run : { ...run, chapter: chapterNumber }
  })
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length

export function splitOversized(
  chapters: readonly DraftChapter[],
  { maxBytes = MAX_CHAPTER_REQUEST_BYTES, maxBlocks = MAX_CHAPTER_BLOCKS } = {},
): DraftChapter[] {
  const budget = maxBytes - bytesOf(chapterRequest({ title: '', blocks: [] })) - 1024
  return chapters.flatMap((chapter) => {
    if (chapter.blocks.length <= maxBlocks && bytesOf(chapterRequest(chapter)) <= maxBytes) return [chapter]
    const parts: BookBlock[][] = [[]]
    let size = 0
    for (const block of chapter.blocks) {
      const blockBytes = bytesOf(JSON.stringify(block)) + 1
      const current = parts.at(-1) as BookBlock[]
      if (current.length && (size + blockBytes > budget || current.length >= maxBlocks)) {
        parts.push([block])
        size = blockBytes
      } else {
        current.push(block)
        size += blockBytes
      }
    }
    return parts.map((blocks, i) =>
      i === 0 ? { ...chapter, blocks } : { title: `${chapter.title} (part ${i + 1})`, blocks },
    )
  })
}

export function oversizedChapters(chapters: readonly DraftChapter[], maxBytes = MAX_CHAPTER_REQUEST_BYTES): number[] {
  return chapters.flatMap((c, i) => (bytesOf(chapterRequest(c)) > maxBytes ? [i] : []))
}

export type ChapterProblem = 'none' | 'too-many' | 'oversized'

export function saveableChapters(
  chapters: readonly DraftChapter[],
): { ok: true; chapters: DraftChapter[] } | { ok: false; problem: ChapterProblem } {
  const saved = splitOversized(
    chapters.map((c, i) => ({ ...c, title: c.title.trim() || `Chapter ${i + 1}` })).filter((c) => c.blocks.length),
  )
  if (!saved.length) return { ok: false, problem: 'none' }
  if (saved.length > MAX_CHAPTERS) return { ok: false, problem: 'too-many' }
  if (oversizedChapters(saved).length) return { ok: false, problem: 'oversized' }
  return { ok: true, chapters: saved }
}

export function previewPages(chapter: DraftChapter, context: RenderContext = NO_PICTURES): string[] {
  return paginate(renderBlocks(chapter.blocks, context))
}

export type PictureState =
  | { ok: true; bytes: number; width: number; height: number }
  | { ok: false; problem: SourceProblem | 'small' }

export type LeftOutReason = SourceProblem | 'book' | 'room'
export const LEFT_OUT_REASONS: readonly LeftOutReason[] = ['remote', 'large', 'unreadable', 'missing', 'book', 'room']

export interface PictureRoom {
  count: number
  bytes: number
  userBytesLeft: number
}

export const BOOK_ROOM = (userBytesLeft: number): PictureRoom => ({
  count: MAX_BOOK_IMAGES,
  bytes: MAX_BOOK_IMAGE_BYTES,
  userBytesLeft,
})

export interface PicturePlan {
  chapters: DraftChapter[]
  uploads: number[]
  bytes: number
  leftOut: Record<LeftOutReason, number>
  numbers: Map<number, number>
}

export function planPictures(
  chapters: readonly DraftChapter[],
  state: (draftNumber: number) => PictureState | undefined,
  room: PictureRoom,
): PicturePlan {
  const numbers = new Map<number, number>()
  const seen = new Set<number>()
  const uploads: number[] = []
  const leftOut = Object.fromEntries(LEFT_OUT_REASONS.map((r) => [r, 0])) as Record<LeftOutReason, number>
  let bytes = 0
  const decide = (draftNumber: number) => {
    if (seen.has(draftNumber)) return
    seen.add(draftNumber)
    const picture = state(draftNumber) ?? { ok: false, problem: 'unreadable' }
    if (!picture.ok) {
      if (picture.problem !== 'small') leftOut[picture.problem]++
      return
    }
    if (uploads.length + 1 > room.count || bytes + picture.bytes > room.bytes) leftOut.book++
    else if (bytes + picture.bytes > room.userBytesLeft) leftOut.room++
    else {
      uploads.push(draftNumber)
      bytes += picture.bytes
      numbers.set(draftNumber, uploads.length)
    }
  }
  const numbered = chapters.map((chapter) => ({
    ...chapter,
    blocks: chapter.blocks.flatMap((block): BookBlock[] => {
      if (block.type !== 'image' || block.image === 0) return [block]
      decide(block.image)
      const n = numbers.get(block.image)
      if (n) return [{ ...block, image: n }]
      return block.caption ? [{ ...block, image: 0 }] : []
    }),
  }))
  return { chapters: numbered, uploads, bytes, leftOut, numbers }
}

export { chapterWords }
