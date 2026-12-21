import '~/client/styles/app.css'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookImporter } from '~/client/features/import/BookImporter'
import { MAX_SOURCE_BYTES } from '~/shared/import/limits'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import notAnImageUrl from '../../../../fixtures/images/not-an-image.jpg?url'
import fieldNotesUrl from '../../../../fixtures/imports/field-notes.epub?url'
import figuresUrl from '../../../../fixtures/imports/figures.epub?url'
import gardenDiaryUrl from '../../../../fixtures/imports/garden-diary.md?url'
import pdfPaperUrl from '../../../../fixtures/imports/pdf-paper.pdf?url'
import pdfScannedUrl from '../../../../fixtures/imports/pdf-scanned.pdf?url'
import readAlongUrl from '../../../../fixtures/imports/read-along.epub?url'
import { json } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/**
 * Every state the importer shows, for its text in English and in the pseudo-locale. The importer reads each file with
 * the real import pipeline; only its requests under `/account/` are answered here, as the server would.
 */
const realFetch = globalThis.fetch.bind(globalThis)

/** Whether a narrated EPUB's audio check is held, so the review stays where it says it is checking. */
const narration = vi.hoisted(() => ({ held: false }))
vi.mock('~/client/features/import/overlay-import', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/client/features/import/overlay-import')>()
  return {
    ...actual,
    checkNarration: (...args: Parameters<typeof actual.checkNarration>) =>
      narration.held ? new Promise<never>(() => {}) : actual.checkNarration(...args),
  }
})

/** The audiobook importer's chunk never loads here, so the importer stays where it says it is loading it. */
vi.mock('~/client/features/audiobook-import/AudiobookImporter', () => new Promise(() => {}))

type Answer = (path: string, init?: RequestInit) => Response | Promise<Response>

const AUDIO_ID = 'audio-1'

/** The server accepting every step of an import, giving each new book the next id, and a narration's audiobook. */
function acceptEverything(): Answer {
  let books = 0
  return async (path, init) => {
    if (path === '/account/books/new')
      return json(200, { id: `book-${++books}`, imageBytesLeft: DEFAULT_LIMITS.userPictureBytes })
    if (path.endsWith('/cover')) return json(200, { cover: { width: 600, height: 900 } })
    if (/\/images\/\d+$/.test(path)) return json(200, { width: 800, height: 600 })
    if (path === '/account/books/new-audiobook') return json(201, { id: AUDIO_ID })
    const chunk = /\/audio\/\d+\?offset=(\d+)$/.exec(path)
    if (chunk) return json(200, { received: Number(chunk[1]) + ((init?.body as Blob | undefined)?.size ?? 0) })
    if (path.endsWith('/overlay')) {
      const body = JSON.parse(String(init?.body)) as { intent: string; from: number; clips: unknown[] }
      return body.intent === 'clips'
        ? json(200, { stored: body.from + body.clips.length })
        : json(200, { matched: 10, total: 10 })
    }
    if (/\/chapters\/\d+$/.test(path) || path.endsWith('/finish')) return json(200, { ok: true })
    if (path.endsWith('/koreader')) return json(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
    return new Response(null, { status: 303 })
  }
}

let answer: Answer

const pathOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

beforeEach(() => {
  narration.held = false
  answer = acceptEverything()
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = pathOf(input)
    return path.startsWith('/account/') ? answer(path, init) : realFetch(input, init)
  })
})

/** Refuses the request to `at` with `reply`, and accepts the rest. */
function refuse(at: (path: string, init?: RequestInit) => boolean, reply: () => Response | Promise<Response>) {
  const accept = acceptEverything()
  answer = (path, init) => (at(path, init) ? reply() : accept(path, init))
}

/** Never answers the request to `at`, so the importer stays where it waits for it; resolves once it is asked. */
function hold(at: (path: string) => boolean): Promise<void> {
  const asked = Promise.withResolvers<void>()
  refuse(at, () => {
    asked.resolve()
    return new Promise<Response>(() => {})
  })
  return asked.promise
}

/** A file names its book with accented letters, as data stays as it is in every language. */
async function fixture(url: string, name: string, type = '') {
  return new File([await (await realFetch(url)).arrayBuffer()], name, { type })
}

const fieldNotes = () => fixture(fieldNotesUrl, 'fíéłð-ńóţéŝ.epub', 'application/epub+zip')
const gardenDiary = () => fixture(gardenDiaryUrl, 'ğàŕðéń-ðíàŕý.md', 'text/markdown')
const figures = () => fixture(figuresUrl, 'fíğúŕéŝ.epub', 'application/epub+zip')
const pdfPaper = () => fixture(pdfPaperUrl, 'ṕðf-ṕàṕéŕ.pdf', 'application/pdf')
const readAlong = () => fixture(readAlongUrl, 'ŕéàð-àłóńğ.epub', 'application/epub+zip')
const numbered = (name: string) => fixture(fieldNotesUrl, name, 'application/epub+zip')

let locale: TestLocale = 'en'

function importer(props: Partial<ComponentProps<typeof BookImporter>> = {}) {
  mount(<BookImporter imageBytesUsed={0} limits={DEFAULT_LIMITS} onImported={async () => {}} {...props} />, {
    locale,
  })
}

/** Drops files on the drop zone the way a browser does. */
function drop(...files: File[]) {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  page
    .getByTestId('drop-zone')
    .element()
    .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
}

/** A file whose reading never finishes, so the importer stays reading it. */
function unread(file: File) {
  const never = new Promise<ArrayBuffer>(() => {})
  vi.spyOn(file, 'arrayBuffer').mockReturnValue(never)
  const slice = file.slice.bind(file)
  vi.spyOn(file, 'slice').mockImplementation((start, end, type) => {
    const part = slice(start, end, type)
    part.arrayBuffer = () => never
    return part
  })
  return file
}

/** Opens a file's review, with its title and author accented, as the file's own are data in English. */
async function review(file: File, props: Partial<ComponentProps<typeof BookImporter>> = {}) {
  importer(props)
  drop(file)
  await expect.element(page.getByTestId('import-title')).toBeVisible()
  await userEvent.fill(page.getByTestId('import-title'), 'Ţĥé Ŝàḿṕłé')
  await userEvent.fill(page.getByTestId('import-author'), 'Àðà Ŀóvéłàćé')
}

/** Opens the review of a book with a cover of its own, and waits for it: the cover is read after the title shows. */
async function reviewFieldNotes() {
  await review(await fieldNotes())
  await expect.element(page.getByTestId('cover-use-generated')).toBeVisible()
}

/** Answers that the reader already has every book, found in the way given. */
function alreadyHas(by: 'file' | 'isbn' | 'title') {
  const duplicate = { id: 'had-1', title: 'Ţĥé Ółð Ŝàḿṕłé', author: 'Àðà Ŀóvéłàćé', by }
  refuse(
    (path) => path === '/account/books/duplicates',
    () => json(200, { duplicate }),
  )
}

const save = () => page.getByTestId('import-save').click()

/** The fixture PDF's fonts as its text styles name them, such as "Source Serif Italic, 11pt": data. */
const PDF_FONTS = ['Geist', 'Source', 'Serif', 'Bold', 'Italic', 'pt']
/** The title of the EPUB the queue imports without a review, Field Notes: data. */
const QUEUED_TITLE = ['Field', 'Notes']

/**
 * The words each state shows that the pseudo-locale leaves as they are, all of them data: the PDF's fonts, the
 * queued EPUB's title, and the files' extensions, which the importer reads them by. A state not named here shows none.
 */
const DATA_WORDS: Record<string, readonly string[]> = {
  'reviewing a PDF': PDF_FONTS,
  'asking before reading a PDF again': PDF_FONTS,
  'a queue saving its first book': ['epub'],
  'a queue stopping': ['epub'],
  'a queue done, with files refused': [...QUEUED_TITLE, 'epub', 'doc', 'md'],
  'a queue held at the hourly limit': [...QUEUED_TITLE, 'epub'],
  'a queue done, with books the reader already has': ['epub'],
}

/** Each state, with what puts the importer in it; each resolves to the test id of what shows it. */
const STATES: [string, () => Promise<string>][] = [
  [
    'the picker, with audiobooks off',
    async () => {
      importer()
      return 'import-file'
    },
  ],
  [
    'the picker, with audiobooks on',
    async () => {
      importer({ audiobooks: true })
      return 'import-file'
    },
  ],
  [
    'a file it doesn’t read',
    async () => {
      importer()
      drop(new File(['old words'], 'ńóţéŝ.doc', { type: 'application/msword' }))
      return 'import-pick-error'
    },
  ],
  [
    'a file over 100 MB',
    async () => {
      importer()
      const huge = new File(['x'], 'ĥúğé.md', { type: 'text/markdown' })
      Object.defineProperty(huge, 'size', { value: MAX_SOURCE_BYTES + 1 })
      drop(huge)
      return 'import-pick-error'
    },
  ],
  [
    'a full library',
    async () => {
      importer({ bookCount: DEFAULT_LIMITS.books })
      drop(await gardenDiary())
      return 'import-pick-error'
    },
  ],
  [
    'books and audio chosen together',
    async () => {
      importer({ audiobooks: true })
      drop(await gardenDiary(), new File(['audio'], 'ţŕàćķ-01.mp3', { type: 'audio/mpeg' }))
      return 'import-pick-error'
    },
  ],
  [
    'audio with audiobooks off',
    async () => {
      importer()
      drop(new File(['audio'], 'ŝţóŕý.m4b', { type: 'audio/mp4' }))
      return 'import-pick-error'
    },
  ],
  [
    'a file with no text',
    async () => {
      importer()
      drop(new File(['---\ntitle: Émṕţý\n---\n'], 'éḿṕţý.md', { type: 'text/markdown' }))
      return 'import-pick-error'
    },
  ],
  [
    'a scanned PDF',
    async () => {
      importer()
      drop(await fixture(pdfScannedUrl, 'ŝćàńńéð.pdf', 'application/pdf'))
      return 'import-pick-error'
    },
  ],
  [
    'a shared file that is gone',
    async () => {
      importer({ initialProblem: 'gone' })
      return 'import-pick-error'
    },
  ],
  [
    'a shared file too large to keep',
    async () => {
      importer({ initialProblem: 'too-large' })
      return 'import-pick-error'
    },
  ],
  [
    'reading a file',
    async () => {
      importer()
      drop(unread(await gardenDiary()))
      return 'import-reading'
    },
  ],
  [
    'reading a PDF',
    async () => {
      importer()
      drop(unread(await pdfPaper()))
      return 'import-reading-cancel'
    },
  ],
  [
    'reviewing a book',
    async () => {
      await reviewFieldNotes()
      return 'import-chapter'
    },
  ],
  [
    'reviewing a book with pictures left out',
    async () => {
      await review(await figures())
      await page.getByTestId('import-pictures-why').click()
      return 'picture-summary'
    },
  ],
  [
    'reviewing a book whose pictures don’t fit the room left',
    async () => {
      await review(await figures(), { imageBytesUsed: DEFAULT_LIMITS.userPictureBytes - 1 })
      await page.getByTestId('import-pictures-why').click()
      return 'picture-summary'
    },
  ],
  [
    'previewing a chapter',
    async () => {
      await reviewFieldNotes()
      await page.getByTestId('import-chapter-preview').first().click()
      return 'import-preview-label'
    },
  ],
  [
    'a bad ISBN and number in series',
    async () => {
      await review(await gardenDiary())
      await userEvent.fill(page.getByTestId('import-isbn'), '123')
      await userEvent.fill(page.getByTestId('import-series-number'), 'x')
      return 'import-series-number-error'
    },
  ],
  ...(['file', 'isbn', 'title'] as const).map((by): [string, () => Promise<string>] => [
    `reviewing a book the reader already has, by its ${by}`,
    async () => {
      alreadyHas(by)
      await review(await gardenDiary())
      return 'import-duplicate'
    },
  ]),
  [
    'every chapter dropped',
    async () => {
      await review(await gardenDiary())
      while (page.getByTestId('import-chapter-drop').elements().length)
        await page.getByTestId('import-chapter-drop').first().click()
      return 'import-no-chapters'
    },
  ],
  [
    'a cover image that can’t be read',
    async () => {
      await review(await gardenDiary())
      await userEvent.upload(page.getByTestId('cover-choose-image'), await fixture(notAnImageUrl, 'ćóvéŕ.jpg'))
      return 'cover-error'
    },
  ],
  [
    'reviewing a PDF',
    async () => {
      await review(await pdfPaper())
      return 'pdf-reading'
    },
  ],
  [
    'asking before reading a PDF again',
    async () => {
      await review(await pdfPaper())
      await page.getByTestId('import-chapter-drop').first().click()
      await page.getByTestId('pdf-style-kind').first().selectOptions('drop')
      return 'pdf-reread-confirm'
    },
  ],
  [
    'saving a book',
    async () => {
      const finishing = hold((path) => path.endsWith('/finish'))
      await review(await gardenDiary())
      await save()
      await finishing
      return 'import-saving'
    },
  ],
  ...(
    [
      ['the library is full', json(409, { error: 'quota', max: 25 })],
      ['the library is full, with no limit named', json(409, { error: 'quota' })],
      ['too many imports this hour', json(429, { error: 'rate' })],
      [
        'too many imports this hour, until a time',
        json(429, { error: 'rate', retryAt: new Date(2026, 11, 4, 14, 32).toISOString() }),
      ],
      ['the reader was signed out', json(401, { error: 'signed-out' })],
      ['the book isn’t valid', json(400, { error: 'invalid' })],
      ['the book is too large', json(413, { error: 'book-too-large' })],
      ['a chapter is too long to upload', json(413, { error: 'request-too-large' })],
      ['part of the book is too long', json(400, { error: 'too-long' })],
      ['a chapter is empty', json(400, { error: 'empty' })],
      ['the book was not found', json(404, { error: 'not-found' })],
      ['the import was incomplete', json(409, { error: 'incomplete' })],
      ['the pictures no longer fit', json(409, { error: 'quota', scope: 'user' })],
      ['the server failed', json(500, { error: 'failed' })],
    ] as const
  ).map(([refusal, reply]): [string, () => Promise<string>] => [
    `saving refused: ${refusal}`,
    async () => {
      refuse(
        (path) => path === '/account/books/new',
        () => reply.clone(),
      )
      await review(await gardenDiary())
      await save()
      return 'import-error'
    },
  ]),
  [
    'saving refused: a picture',
    async () => {
      refuse(
        (path) => path.endsWith('/images/2'),
        () => json(409, { error: 'quota', scope: 'user' }),
      )
      await review(await figures())
      await save()
      return 'import-error'
    },
  ],
  [
    'a queue saving its first book',
    async () => {
      const finishing = hold((path) => path === '/account/books/book-1/finish')
      importer()
      drop(await numbered('óńé.epub'), await numbered('ţŵó.epub'), await numbered('ţĥŕéé.epub'))
      await finishing
      return 'import-queue-stop'
    },
  ],
  [
    'a queue stopping',
    async () => {
      const finishing = hold((path) => path === '/account/books/book-1/finish')
      importer()
      drop(await numbered('óńé.epub'), await numbered('ţŵó.epub'))
      await finishing
      await page.getByTestId('import-queue-stop').click()
      await expect.element(page.getByTestId('import-queue-stop')).toHaveAttribute('aria-disabled', 'true')
      return 'import-queue-stop'
    },
  ],
  [
    'a queue done, with files refused',
    async () => {
      importer({ bookCount: DEFAULT_LIMITS.books - 1 })
      const huge = new File(['x'], 'ĥúğé.md', { type: 'text/markdown' })
      Object.defineProperty(huge, 'size', { value: MAX_SOURCE_BYTES + 1 })
      drop(
        await numbered('óńé.epub'),
        new File(['old words'], 'ńóţéŝ.doc'),
        huge,
        new File(['---\ntitle: Émṕţý\n---\n'], 'éḿṕţý.md', { type: 'text/markdown' }),
        await numbered('ţŵó.epub'),
      )
      return 'import-queue-done'
    },
  ],
  [
    'a queue done, with books the reader already has',
    async () => {
      alreadyHas('title')
      importer()
      drop(await numbered('óńé.epub'), await numbered('ţŵó.epub'))
      return 'import-queue-done'
    },
  ],
  [
    'a queue held at the hourly limit',
    async () => {
      const accept = acceptEverything()
      let starts = 0
      const retryAt = new Date(2026, 11, 4, 14, 32).toISOString()
      answer = (path, init) =>
        path === '/account/books/new' && ++starts === 2 ? json(429, { error: 'rate', retryAt }) : accept(path, init)
      importer()
      drop(await numbered('óńé.epub'), await numbered('ţŵó.epub'), await numbered('ţĥŕéé.epub'))
      return 'import-queue-retry'
    },
  ],
  [
    'checking a narration’s audio',
    async () => {
      narration.held = true
      await review(await readAlong(), { audiobooks: true })
      return 'import-overlay-checking'
    },
  ],
  [
    'loading the audiobook importer',
    async () => {
      importer({ audiobooks: true })
      drop(new File(['audio'], 'ŝţóŕý.m4b', { type: 'audio/mp4' }))
      return 'audiobook-import-loading'
    },
  ],
  [
    'a narration to import',
    async () => {
      await review(await readAlong(), { audiobooks: true })
      return 'import-overlay-keep'
    },
  ],
  [
    'a narration left out, with audiobooks off',
    async () => {
      await review(await readAlong())
      await expect.element(page.getByTestId('import-overlay')).toBeVisible()
      return 'import-overlay'
    },
  ],
  [
    'a narration left out, with room for one book',
    async () => {
      await review(await readAlong(), { audiobooks: true, bookCount: DEFAULT_LIMITS.books - 1 })
      await expect.element(page.getByTestId('import-overlay')).toBeVisible()
      return 'import-overlay'
    },
  ],
  [
    'uploading a narration',
    async () => {
      const uploading = hold((path) => /\/audio\/\d+\?offset=/.test(path))
      await review(await readAlong(), { audiobooks: true })
      await save()
      await uploading
      return 'import-narration-status'
    },
  ],
  [
    'a narration that failed',
    async () => {
      refuse(
        (path, init) => path.endsWith('/overlay') && String(init?.body).includes('"match"'),
        () => json(404, { error: 'not_found' }),
      )
      await review(await readAlong(), { audiobooks: true })
      await save()
      await expect.element(page.getByTestId('import-narration-failed'), { timeout: 15_000 }).toBeVisible()
      return 'import-narration-book'
    },
  ],
]

/** Puts the importer in a state in `shownIn`, and waits until it shows it. */
async function show(act: () => Promise<string>, shownIn: TestLocale) {
  locale = shownIn
  const shown = await act()
  await expect.element(page.getByTestId(shown).first()).toBeVisible()
  /** A chapter's preview and a PDF's text styles show samples of the book's own text, which is data. */
  for (const sample of document.querySelectorAll('.prose-reader, [data-testid="pdf-style"] td:first-child'))
    sample.textContent = ''
}

/**
 * The states whose English snapshots were recorded after the conversion, when their checks were added: each was
 * checked word for word against the code before it, rather than recorded from it.
 */
const RECORDED_AFTER = new Set(['checking a narration’s audio', 'loading the audiobook importer'])

/** The states added since the conversion, which have no earlier text to compare with. */
const ADDED_SINCE = new Set([
  ...['file', 'isbn', 'title'].map((by) => `reviewing a book the reader already has, by its ${by}`),
  'a queue done, with books the reader already has',
])

describe('BookImporter’s text', () => {
  it.each(STATES.filter(([state]) => !RECORDED_AFTER.has(state) && !ADDED_SINCE.has(state)))(
    'reads in English as it did before translation: %s',
    async (_state, act) => {
      await show(act, 'en')
      expect(visibleText(document.body)).toMatchSnapshot()
    },
    30_000,
  )

  it.each(STATES.filter(([state]) => RECORDED_AFTER.has(state)))(
    'reads in English: %s (recorded after translation, checked against the earlier code)',
    async (_state, act) => {
      await show(act, 'en')
      expect(visibleText(document.body)).toMatchSnapshot()
    },
    30_000,
  )

  it.each(STATES.filter(([state]) => ADDED_SINCE.has(state)))(
    'reads in English: %s',
    async (_state, act) => {
      await show(act, 'en')
      expect(visibleText(document.body)).toMatchSnapshot()
    },
    30_000,
  )

  it.each(STATES)(
    'leaves no English in the pseudo-locale: %s',
    async (state, act) => {
      await show(act, 'en-XA')
      expect(untranslatedWords(visibleText(document.body), ['Folio', ...(DATA_WORDS[state] ?? [])])).toEqual([])
    },
    30_000,
  )
})

describe('BookImporter’s PDF review', () => {
  it('has no accessibility problems with the question before reading a PDF again open', async () => {
    locale = 'en'
    await review(await pdfPaper())
    await page.getByTestId('import-chapter-drop').first().click()
    await page.getByTestId('pdf-style-kind').first().selectOptions('drop')
    await expect.element(page.getByTestId('pdf-reread-dialog')).toBeVisible()
    await expectNoAxeViolations(document.body)
  }, 30_000)
})

describe('BookImporter’s notice of a book the reader already has', () => {
  it.each(STATES.filter(([state]) => ADDED_SINCE.has(state)))(
    'has no accessibility problems: %s',
    async (_state, act) => {
      locale = 'en'
      await expect.element(page.getByTestId(await act()).first()).toBeVisible()
      await expectNoAxeViolations(document.body)
    },
    30_000,
  )
})
