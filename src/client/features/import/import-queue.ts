import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { DraftBook } from '~/shared/import/blocks'
import { type ChapterProblem, ImportError, sourceKind } from '~/shared/import/draft'
import { IMPORTS_PER_HOUR, MAX_SOURCE_BYTES } from '~/shared/import/limits'
import type { Duplicate } from '~/shared/import/same-book'
import type { KoreaderSource } from '~/shared/koreader/source'
import type { ImportProblem, Refusal } from './import-client'
import {
  bookQuotaText,
  importFileText,
  importSaveText,
  READ_FAILED,
  SAVE_FAILED,
  SOURCE_TOO_LARGE,
  UNKNOWN_FILE,
} from './import-problems'
import type { PreparedDraft } from './prepare-draft'
import { type PrivateBookSteps, type SaveProgress, savePrivateBook } from './private-book-save'

export type QueueState =
  | { kind: 'waiting' }
  | { kind: 'reading' }
  | { kind: 'saving'; progress: SaveProgress }
  /** `offered` when a match for it waits on My books for the reader to confirm. */
  | { kind: 'imported'; id: string; title: string; offered?: true }
  /** Not imported, as the reader already has the book: the id and title of the one they have. */
  | { kind: 'duplicate'; id: string; title: string }
  | { kind: 'refused'; message: MessageDescriptor }
  | { kind: 'held'; message: MessageDescriptor; retryAt?: string }

export interface QueueItem {
  key: string
  fileName: string
  file: File
  state: QueueState
}

/** A file as read: its draft, and for a PDF the way to free the document once the book is saved or refused. */
export interface QueueRead {
  draft: DraftBook
  close?: () => void
  /** For an EPUB or a PDF, its fingerprints, so KOReader can find the book once it is saved. */
  koreader?: KoreaderSource | null
}

export interface QueueSteps {
  /** The page's locale, which writes the numbers and times in what the queue says. */
  locale: string
  /** The picture room left in the library when the queue starts; each saved book's pictures are taken off it. */
  imageBytesLeft: number
  /** Whether the reader has new books looked up by title and author. */
  titleLookup: boolean
  read(file: File): Promise<QueueRead>
  /**
   * The book the reader already has of a file, when it is sure enough to skip the file, or null. Asked just before each
   * save, so two files of one book in one queue are found.
   */
  duplicate(draft: DraftBook, koreader: KoreaderSource | null): Promise<Duplicate | null>
  prepare(draft: DraftBook, imageBytesLeft: number): Promise<PreparedDraft | { ok: false; problem: ChapterProblem }>
  book: PrivateBookSteps<Refusal<ImportProblem>>
}

const books = IMPORTS_PER_HOUR

/** Why a file past the hourly limit wasn't queued: it would only wait an hour. */
export const TOO_MANY_TEXT = msg`At most ${books} books can be imported at once. Choose this one again later.`

const refused = (message: MessageDescriptor): QueueState => ({ kind: 'refused', message })

/**
 * Lists the files chosen, in order. A file the importer can't read, or too large, is refused at once, with the
 * picker's own message; so is each file past the room left in the library, and past the hourly import limit.
 */
export function queueFiles(
  files: readonly File[],
  { bookCount, maxBooks, locale }: { bookCount: number; maxBooks: number; locale: string },
): QueueItem[] {
  const room = Math.max(0, maxBooks - bookCount)
  let queued = 0
  const stateOf = (file: File): QueueState => {
    if (!sourceKind(file.name)) return refused(UNKNOWN_FILE)
    if (file.size > MAX_SOURCE_BYTES) return refused(SOURCE_TOO_LARGE)
    if (queued >= room) return refused(bookQuotaText(maxBooks, locale))
    if (queued >= IMPORTS_PER_HOUR) return refused(TOO_MANY_TEXT)
    queued++
    return { kind: 'waiting' }
  }
  return files.map((file, i) => ({ key: `file-${i}`, fileName: file.name, file, state: stateOf(file) }))
}

const runnable = (item: QueueItem) => item.state.kind === 'waiting'

/**
 * Imports the waiting files, and those held at the hourly limit, one after another, as they were read. A file that
 * can't be read or saved is refused and the next one starts, and a book the reader already has is skipped. The hourly
 * limit holds the rest, with the time it lets the next import through; the book limit refuses the rest. Stopping lets
 * the book being saved finish and leaves the rest waiting.
 */
export async function runQueue(
  items: readonly QueueItem[],
  steps: QueueSteps,
  onChange: (items: QueueItem[]) => void,
  signal: AbortSignal,
): Promise<QueueItem[]> {
  let current: QueueItem[] = items.map((item) =>
    item.state.kind === 'held' ? { ...item, state: { kind: 'waiting' } } : item,
  )
  if (current.some((item, i) => item !== items[i])) onChange(current)
  const set = (key: string, state: QueueState, rest = false) => {
    current = current.map((item) => (item.key === key || (rest && runnable(item)) ? { ...item, state } : item))
    onChange(current)
  }
  let imageBytesLeft = steps.imageBytesLeft

  /** Imports one file, and answers whether the queue must stop there. */
  async function importOne({ key, file }: QueueItem): Promise<boolean> {
    let read: QueueRead | undefined
    try {
      set(key, { kind: 'reading' })
      let prepared: Awaited<ReturnType<QueueSteps['prepare']>>
      try {
        read = await steps.read(file)
        const had = await steps.duplicate(read.draft, read.koreader ?? null).catch(() => null)
        if (had) {
          set(key, { kind: 'duplicate', id: had.id, title: had.title })
          return false
        }
        prepared = await steps.prepare(read.draft, imageBytesLeft)
      } catch (error) {
        set(key, refused(error instanceof ImportError ? importFileText(error.problem, steps.locale) : READ_FAILED))
        return false
      }
      if (!prepared.ok) {
        set(key, refused(importSaveText(prepared, steps.locale)))
        return false
      }
      const draft = { ...prepared.draft, koreader: read.koreader ?? null, titleLookup: steps.titleLookup }
      const saved = await savePrivateBook(draft, steps.book, (progress) =>
        set(key, { kind: 'saving', progress }),
      ).catch(() => null)
      if (!saved) {
        set(key, refused(SAVE_FAILED))
        return false
      }
      if (saved.ok) {
        imageBytesLeft -= draft.pictures.reduce((n, picture) => n + picture.size, 0)
        const { id, offered } = saved
        set(key, { kind: 'imported', id, title: draft.book.title, ...(offered ? { offered } : {}) })
        return false
      }
      const message = importSaveText(saved, steps.locale)
      if (saved.at === 'start' && saved.refused.problem === 'rate') {
        const { retryAt } = saved.refused
        set(key, retryAt ? { kind: 'held', message, retryAt } : { kind: 'held', message }, true)
        return true
      }
      if (saved.at === 'start' && saved.refused.problem === 'quota') {
        set(key, refused(message), true)
        return true
      }
      set(key, refused(message))
      return false
    } finally {
      read?.close?.()
    }
  }

  for (const { key } of items) {
    if (signal.aborted) break
    const item = current.find((each) => each.key === key)
    if (item && runnable(item) && (await importOne(item))) break
  }
  return current
}
