import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it, vi } from 'vitest'
import type { ImportProblem, Refusal } from '~/client/features/import/import-client'
import {
  bookQuotaText as bookQuotaMessage,
  IMPORT_PROBLEM_TEXT as IMPORT_PROBLEMS,
  SOURCE_TOO_LARGE as SOURCE_TOO_LARGE_MESSAGE,
} from '~/client/features/import/import-problems'
import {
  type QueueItem,
  type QueueState,
  type QueueSteps,
  queueFiles,
  runQueue,
  TOO_MANY_TEXT,
} from '~/client/features/import/import-queue'
import type { PrivateBookSteps } from '~/client/features/import/private-book-save'
import type { DraftBook } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import { ImportError, UNKNOWN_FILE_TEXT } from '~/shared/import/draft'
import { MAX_SOURCE_BYTES } from '~/shared/import/limits'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const en = (message: MessageDescriptor) => english._(message)
const bookQuotaText = (max: number) => en(bookQuotaMessage(max, 'en'))
const SOURCE_TOO_LARGE = en(SOURCE_TOO_LARGE_MESSAGE)
const IMPORT_PROBLEM_TEXT = {
  invalid: en(IMPORT_PROBLEMS.invalid),
  failed: en(IMPORT_PROBLEMS.failed),
  rate: (retryAt?: string) => en(IMPORT_PROBLEMS.rate(retryAt, 'en')),
}

/** A file's state with its message in English, as an English page shows it. */
const inEnglish = (state: QueueState) => ('message' in state ? { ...state, message: en(state.message) } : state)

const file = (name: string) => new File(['x'], name)
const files = (n: number) => Array.from({ length: n }, (_, i) => file(`book ${i + 1}.epub`))
const ROOM = { bookCount: 0, maxBooks: 25, locale: 'en' }

const draftOf = (title: string): DraftBook => ({
  title,
  author: 'Ada',
  language: 'en',
  details: NO_DETAILS,
  cover: null,
  chapters: [{ title: 'One', blocks: [{ type: 'paragraph', runs: [{ text: 'a' }] }] }],
  pictures: [],
})

type StartAnswer = Awaited<ReturnType<PrivateBookSteps<Refusal<ImportProblem>>['start']>>

/**
 * Steps that read each file as a book titled by its name, and save it as `book-<n>`, unless `start` answers otherwise.
 * `log` records what happened, in order.
 */
function stepsOf(
  more: { read?: QueueSteps['read']; start?: (title: string) => StartAnswer | undefined; onSaved?: () => void } = {},
) {
  const log: string[] = []
  let saved = 0
  const steps: QueueSteps = {
    locale: 'en',
    imageBytesLeft: 1000,
    titleLookup: false,
    read:
      more.read ??
      (async (picked) => {
        log.push(`read ${picked.name}`)
        return { draft: draftOf(picked.name.replace(/\.\w+$/, '')) }
      }),
    duplicate: async () => null,
    prepare: async (draft) => ({
      ok: true,
      picturesLeftOut: 0,
      draft: {
        book: {
          title: draft.title,
          author: draft.author,
          language: draft.language,
          ...NO_DETAILS,
          pageProgression: null,
          textDirection: null,
        },
        chapters: draft.chapters,
        pictures: [],
      },
    }),
    book: {
      start: async (book) => {
        log.push(`start ${book.title}`)
        return more.start?.(book.title) ?? { ok: true, value: { id: `book-${++saved}` } }
      },
      uploadPicture: async () => ({ ok: true }),
      uploadChapter: async () => ({ ok: true }),
      finish: async () => {
        more.onSaved?.()
        return { ok: true }
      },
      discard: () => {},
    },
  }
  return { steps, log }
}

const states = (items: readonly QueueItem[]) => items.map((item) => [item.fileName, inEnglish(item.state)])

describe('queueFiles', () => {
  it('lists each file waiting, in the order chosen, with a key of its own', () => {
    const items = queueFiles([file('b.epub'), file('a.pdf'), file('b.epub')], ROOM)
    expect(items.map((item) => [item.fileName, item.state.kind])).toEqual([
      ['b.epub', 'waiting'],
      ['a.pdf', 'waiting'],
      ['b.epub', 'waiting'],
    ])
    expect(new Set(items.map((item) => item.key)).size).toBe(3)
  })

  it('queues at most the hourly limit, and says why the rest weren’t', () => {
    const items = queueFiles(files(12), ROOM)
    expect(items.filter((item) => item.state.kind === 'waiting')).toHaveLength(10)
    expect(states(items.slice(10))).toEqual([
      [
        'book 11.epub',
        { kind: 'refused', message: 'At most 10 books can be imported at once. Choose this one again later.' },
      ],
      [
        'book 12.epub',
        { kind: 'refused', message: 'At most 10 books can be imported at once. Choose this one again later.' },
      ],
    ])
  })

  it('refuses the files past the room left in the library, naming the book limit', () => {
    const items = queueFiles(files(4), { bookCount: 23, maxBooks: 25, locale: 'en' })
    expect(items.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'waiting' },
      { kind: 'waiting' },
      { kind: 'refused', message: bookQuotaText(25) },
      { kind: 'refused', message: bookQuotaText(25) },
    ])
  })

  it('refuses a file it can’t read, or one too large, at once, without taking a place', () => {
    const large = file('large.epub')
    Object.defineProperty(large, 'size', { value: MAX_SOURCE_BYTES + 1 })
    const items = queueFiles([file('photo.jpg'), large, file('a.epub')], { bookCount: 24, maxBooks: 25, locale: 'en' })
    expect(states(items)).toEqual([
      ['photo.jpg', { kind: 'refused', message: UNKNOWN_FILE_TEXT }],
      ['large.epub', { kind: 'refused', message: SOURCE_TOO_LARGE }],
      ['a.epub', { kind: 'waiting' }],
    ])
  })
})

describe('runQueue', () => {
  it('links each saved book to the file it was read from, for KOReader', async () => {
    const { steps } = stepsOf({
      read: async (picked) => ({
        draft: draftOf(picked.name),
        koreader: { partialMd5: 'a'.repeat(32), nameMd5: 'b'.repeat(32), format: 'pdf', pdfPages: 4 },
      }),
    })
    const linked: [string, unknown][] = []
    steps.book.linkFile = async (id, body) => {
      linked.push([id, body])
      return true
    }
    await runQueue(queueFiles([file('a.pdf')], ROOM), steps, () => {}, new AbortController().signal)
    expect(linked).toEqual([
      ['book-1', { partialMd5: 'a'.repeat(32), nameMd5: 'b'.repeat(32), format: 'pdf', pdfPages: 4 }],
    ])
  })

  it('imports the waiting files one after another, in order, reporting each change', async () => {
    const { steps, log } = stepsOf()
    const changes: QueueItem[][] = []
    const done = await runQueue(
      queueFiles(files(3), ROOM),
      steps,
      (items) => changes.push(items),
      new AbortController().signal,
    )
    expect(log).toEqual([
      'read book 1.epub',
      'start book 1',
      'read book 2.epub',
      'start book 2',
      'read book 3.epub',
      'start book 3',
    ])
    expect(done.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'imported', id: 'book-1', title: 'book 1' },
      { kind: 'imported', id: 'book-2', title: 'book 2' },
      { kind: 'imported', id: 'book-3', title: 'book 3' },
    ])
    const firstKinds = changes.map((items) => items[0]?.state.kind)
    expect(firstKinds.slice(0, 3)).toEqual(['reading', 'saving', 'saving'])
    expect(changes.find((items) => items[0]?.state.kind === 'saving')?.[0]?.state).toEqual({
      kind: 'saving',
      progress: { stage: 'chapters', done: 0, total: 1 },
    })
    expect(changes.at(-1)).toEqual(done)
  })

  it('lists a file that can’t be read with its reason, and goes on to the next', async () => {
    const { steps } = stepsOf()
    const read = steps.read
    steps.read = async (picked) => {
      if (picked.name === 'book 1.epub') throw new ImportError('No text was found in this file.', { code: 'no-text' })
      if (picked.name === 'book 2.epub') throw new Error('out of memory')
      return read(picked)
    }
    const done = await runQueue(queueFiles(files(3), ROOM), steps, () => {}, new AbortController().signal)
    expect(done.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'refused', message: 'No text was found in this file.' },
      { kind: 'refused', message: 'This file couldn’t be read.' },
      { kind: 'imported', id: 'book-1', title: 'book 3' },
    ])
  })

  it('lists a book that can’t be saved with the text the single import shows, and goes on', async () => {
    const { steps } = stepsOf({
      start: (title) => (title === 'book 1' ? { ok: false, problem: 'invalid' } : undefined),
    })
    steps.prepare = async (draft) =>
      draft.title === 'book 2' ? { ok: false, problem: 'none' } : stepsOf().steps.prepare(draft, 0)
    const done = await runQueue(queueFiles(files(3), ROOM), steps, () => {}, new AbortController().signal)
    expect(done.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'refused', message: IMPORT_PROBLEM_TEXT.invalid },
      { kind: 'refused', message: 'Keep at least one chapter.' },
      { kind: 'imported', id: 'book-1', title: 'book 3' },
    ])
  })

  it('lists a save that throws as the general failure', async () => {
    const { steps } = stepsOf()
    steps.book.finish = async () => {
      throw new TypeError('Failed to fetch')
    }
    const [item] = await runQueue(queueFiles(files(1), ROOM), steps, () => {}, new AbortController().signal)
    expect(item && inEnglish(item.state)).toEqual({ kind: 'refused', message: IMPORT_PROBLEM_TEXT.failed })
  })

  it('lists a save that can’t even start as the general failure, and goes on', async () => {
    const { steps } = stepsOf()
    const start = steps.book.start
    steps.book.start = async (book) => {
      if (book.title === 'book 1') throw new TypeError('Failed to fetch')
      return start(book)
    }
    const done = await runQueue(queueFiles(files(2), ROOM), steps, () => {}, new AbortController().signal)
    expect(done.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'refused', message: IMPORT_PROBLEM_TEXT.failed },
      { kind: 'imported', id: 'book-1', title: 'book 2' },
    ])
  })

  it('holds the file and every waiting one at the hourly limit, with the time, and runs them again later', async () => {
    const retryAt = '2026-12-04T14:32:00.000Z'
    let limited = true
    const { steps, log } = stepsOf({
      start: (title) => (title === 'book 2' && limited ? { ok: false, problem: 'rate', retryAt } : undefined),
    })
    const signal = new AbortController().signal
    const held = await runQueue(queueFiles(files(3), ROOM), steps, () => {}, signal)
    const message = IMPORT_PROBLEM_TEXT.rate(retryAt)
    expect(held.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'imported', id: 'book-1', title: 'book 1' },
      { kind: 'held', message, retryAt },
      { kind: 'held', message, retryAt },
    ])
    expect(log).not.toContain('read book 3.epub')

    limited = false
    const changes: QueueItem[][] = []
    const done = await runQueue(held, steps, (items) => changes.push(items), signal)
    expect(changes[0]?.map((item) => item.state.kind)).toEqual(['imported', 'waiting', 'waiting'])
    expect(done.map((item) => item.state.kind)).toEqual(['imported', 'imported', 'imported'])
  })

  it('refuses the file and every waiting one when the library fills, naming the limit', async () => {
    const { steps } = stepsOf({
      start: (title) => (title === 'book 2' ? { ok: false, problem: 'quota', max: 25 } : undefined),
    })
    const done = await runQueue(queueFiles(files(3), ROOM), steps, () => {}, new AbortController().signal)
    expect(done.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'imported', id: 'book-1', title: 'book 1' },
      { kind: 'refused', message: bookQuotaText(25) },
      { kind: 'refused', message: bookQuotaText(25) },
    ])
  })

  it('lets the book being saved finish when stopped, and leaves the rest waiting', async () => {
    const controller = new AbortController()
    const { steps, log } = stepsOf({ onSaved: () => controller.abort() })
    const done = await runQueue(queueFiles(files(3), ROOM), steps, () => {}, controller.signal)
    expect(done.map((item) => inEnglish(item.state))).toEqual([
      { kind: 'imported', id: 'book-1', title: 'book 1' },
      { kind: 'waiting' },
      { kind: 'waiting' },
    ])
    expect(log).toEqual(['read book 1.epub', 'start book 1'])
  })

  it('skips a book the reader already has, naming the one they have, closes its file, and goes on', async () => {
    const closed: string[] = []
    const koreader = { partialMd5: 'a'.repeat(32), nameMd5: 'b'.repeat(32), format: 'pdf' as const }
    const { steps, log } = stepsOf({
      read: async (picked) => ({ draft: draftOf(picked.name), koreader, close: () => closed.push(picked.name) }),
    })
    const asked: unknown[] = []
    steps.duplicate = async (draft, source) => {
      asked.push([draft.title, source])
      return draft.title === 'a.pdf' ? { id: 'had', title: 'The A Book', author: 'Ada', by: 'file' } : null
    }
    const prepared: string[] = []
    const { prepare } = steps
    steps.prepare = (draft, left) => {
      prepared.push(draft.title)
      return prepare(draft, left)
    }
    const done = await runQueue(
      queueFiles([file('a.pdf'), file('b.pdf')], ROOM),
      steps,
      () => {},
      new AbortController().signal,
    )
    expect(done.map((item) => item.state)).toEqual([
      { kind: 'duplicate', id: 'had', title: 'The A Book' },
      { kind: 'imported', id: 'book-1', title: 'b.pdf' },
    ])
    expect(asked).toEqual([
      ['a.pdf', koreader],
      ['b.pdf', koreader],
    ])
    expect(prepared).toEqual(['b.pdf'])
    expect(log).toEqual(['start b.pdf'])
    expect(closed).toEqual(['a.pdf', 'b.pdf'])
  })

  it('finds the second of two files of one book once the first is saved', async () => {
    const { steps, log } = stepsOf({ read: async () => ({ draft: draftOf('Emma') }) })
    steps.duplicate = async () =>
      log.includes('start Emma') ? { id: 'book-1', title: 'Emma', author: 'Ada', by: 'title' } : null
    const done = await runQueue(queueFiles(files(2), ROOM), steps, () => {}, new AbortController().signal)
    expect(done.map((item) => item.state)).toEqual([
      { kind: 'imported', id: 'book-1', title: 'Emma' },
      { kind: 'duplicate', id: 'book-1', title: 'Emma' },
    ])
  })

  it('imports a file whose check fails', async () => {
    const { steps } = stepsOf()
    steps.duplicate = async () => {
      throw new TypeError('Failed to fetch')
    }
    const [item] = await runQueue(queueFiles(files(1), ROOM), steps, () => {}, new AbortController().signal)
    expect(item?.state).toEqual({ kind: 'imported', id: 'book-1', title: 'book 1' })
  })

  it('closes a PDF once it is saved or refused', async () => {
    const closed: string[] = []
    const { steps } = stepsOf({
      read: async (picked) => ({ draft: draftOf(picked.name), close: () => closed.push(picked.name) }),
      start: (title) => (title === 'b.pdf' ? { ok: false, problem: 'invalid' } : undefined),
    })
    await runQueue(queueFiles([file('a.pdf'), file('b.pdf')], ROOM), steps, () => {}, new AbortController().signal)
    expect(closed).toEqual(['a.pdf', 'b.pdf'])
  })

  it('plans each book’s pictures with the room the books before it left', async () => {
    const { steps } = stepsOf()
    const rooms: number[] = []
    steps.prepare = async (draft, imageBytesLeft) => {
      rooms.push(imageBytesLeft)
      const prepared = await stepsOf().steps.prepare(draft, imageBytesLeft)
      return prepared.ok
        ? { ...prepared, draft: { ...prepared.draft, pictures: [new Blob(['x'.repeat(300)])] } }
        : prepared
    }
    await runQueue(queueFiles(files(3), ROOM), steps, () => {}, new AbortController().signal)
    expect(rooms).toEqual([1000, 700, 400])
  })
})

describe('the queue’s own refusal in the pseudo-locale', () => {
  it('leaves no English', () => {
    expect(untranslatedWords([testI18n('en-XA')._(TOO_MANY_TEXT)])).toEqual([])
  })
})

describe('runQueue: filling in details from the ISBN', () => {
  it('looks books without an ISBN up too when titles may be, and says which have a match to check', async () => {
    const { steps } = stepsOf()
    const fillDetails = vi.fn(async (id: string) => ({ filled: [], offered: id === 'book-2' }))
    const run = (titleLookup: boolean) =>
      runQueue(
        queueFiles(files(2), ROOM),
        { ...steps, titleLookup, book: { ...steps.book, fillDetails } },
        () => {},
        new AbortController().signal,
      )
    expect(states(await run(true))).toEqual([
      ['book 1.epub', { kind: 'imported', id: 'book-1', title: 'book 1' }],
      ['book 2.epub', { kind: 'imported', id: 'book-2', title: 'book 2', offered: true }],
    ])
    fillDetails.mockClear()
    await run(false)
    expect(fillDetails).not.toHaveBeenCalled()
  })

  it('looks each saved book up, and imports every one though a lookup fails', async () => {
    const { steps } = stepsOf()
    const asked: string[] = []
    const withIsbn: QueueSteps = {
      ...steps,
      prepare: async (draft, left) => {
        const prepared = await steps.prepare(draft, left)
        if (!prepared.ok) return prepared
        const book = { ...prepared.draft.book, isbn: '9780141439518' }
        return { ...prepared, draft: { ...prepared.draft, book } }
      },
      book: {
        ...steps.book,
        fillDetails: async (id) => {
          asked.push(id)
          if (id === 'book-1') throw new Error('offline')
          return { filled: ['cover'], offered: false }
        },
      },
    }
    const seen: QueueState[] = []
    const done = await runQueue(
      queueFiles(files(2), ROOM),
      withIsbn,
      (items) => seen.push(...items.map((item) => item.state)),
      new AbortController().signal,
    )
    expect(asked).toEqual(['book-1', 'book-2'])
    expect(done.map((item) => item.state.kind)).toEqual(['imported', 'imported'])
    expect(seen).toContainEqual({ kind: 'saving', progress: { stage: 'details', done: 0, total: 1 } })
  })
})
