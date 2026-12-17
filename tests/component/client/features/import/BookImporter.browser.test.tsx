import type { MessageDescriptor } from '@lingui/core'
import { type ComponentProps, StrictMode, useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import {
  type AudiobookProblem,
  problem,
  problemText as problemMessage,
} from '~/client/features/audiobook-import/audiobook-problems'
import { IMAGE_PROBLEMS } from '~/client/features/book-details/CoverChooser'
import { BookImporter } from '~/client/features/import/BookImporter'
import {
  BAD_ISBN as BAD_ISBN_MESSAGE,
  bookQuotaText as bookQuotaMessage,
  IMPORT_PROBLEM_TEXT as IMPORT_PROBLEMS,
  PICTURE_FAILED as PICTURE_FAILED_MESSAGE,
  SAVE_FAILED as SAVE_FAILED_MESSAGE,
  SHARED_FILE_GONE as SHARED_FILE_GONE_MESSAGE,
} from '~/client/features/import/import-problems'
import type { CoverRefusal } from '~/client/features/import/private-book-save'
import { byteSize } from '~/client/lib/byte-size'
import { MAX_SOURCE_BYTES } from '~/shared/import/limits'
import { PDF_SCANNED } from '~/shared/import/pdf/extract'
import { nameMd5, partialMd5 } from '~/shared/koreader/digest'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import coverJpgUrl from '../../../../fixtures/images/cover.jpg?url'
import notAnImageUrl from '../../../../fixtures/images/not-an-image.jpg?url'
import fieldNotesAzw3Url from '../../../../fixtures/imports/field-notes.azw3?url'
import fieldNotesDocxUrl from '../../../../fixtures/imports/field-notes.docx?url'
import fieldNotesUrl from '../../../../fixtures/imports/field-notes.epub?url'
import figuresUrl from '../../../../fixtures/imports/figures.epub?url'
import gardenDiaryUrl from '../../../../fixtures/imports/garden-diary.md?url'
import pdfPaperUrl from '../../../../fixtures/imports/pdf-paper.pdf?url'
import pdfScannedUrl from '../../../../fixtures/imports/pdf-scanned.pdf?url'
import readAlongUrl from '../../../../fixtures/imports/read-along.epub?url'
import teamHandbookUrl from '../../../../fixtures/imports/team-handbook.zip?url'
import { makeMobi } from '../../../../fixtures/mobi'
import { json } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { testI18n } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/** The importer's messages as an English page says them. */
const english = testI18n('en')
const en = (message: MessageDescriptor) => english._(message)
const problemText = (found: AudiobookProblem) => en(problemMessage(found, (bytes) => byteSize(english, bytes), 'en'))
const bookQuotaText = (max: number) => en(bookQuotaMessage(max, 'en'))
const IMPORT_PROBLEM_TEXT = {
  rate: (retryAt?: string) => en(IMPORT_PROBLEMS.rate(retryAt, 'en')),
  'signed-out': en(IMPORT_PROBLEMS['signed-out']),
  'request-too-large': en(IMPORT_PROBLEMS['request-too-large']),
  incomplete: en(IMPORT_PROBLEMS.incomplete),
  'quota-user': en(IMPORT_PROBLEMS['quota-user']),
}
const BAD_ISBN = en(BAD_ISBN_MESSAGE)
const PICTURE_FAILED = en(PICTURE_FAILED_MESSAGE)
const SAVE_FAILED = en(SAVE_FAILED_MESSAGE)
const SHARED_FILE_GONE = en(SHARED_FILE_GONE_MESSAGE)

/**
 * BookImporter reads the file in the browser with the real import pipeline, and only its uploads go over the network.
 * Every request under `/account/` is answered here, as the server would; anything else, such as the fixture files
 * themselves, goes to the real fetch.
 */
const realFetch = globalThis.fetch.bind(globalThis)

type Answer = (path: string, init?: RequestInit) => Response | Promise<Response>

const BOOK_ID = 'book-1'
/** Where the importer asks whether the reader already has the book. */
const DUPLICATES = '/account/books/duplicates'

/** The server accepting every step of an import. */
const acceptEverything: Answer = (path) => {
  if (path === '/account/books/new') return json(200, { id: BOOK_ID, imageBytesLeft: DEFAULT_LIMITS.userPictureBytes })
  if (path.startsWith(`/account/books/${BOOK_ID}/cover`)) return json(200, { cover: { width: 600, height: 900 } })
  if (/\/images\/\d+$/.test(path)) return json(200, { width: 800, height: 600 })
  if (/\/chapters\/\d+$/.test(path) || path.endsWith('/finish')) return json(200, { ok: true })
  if (path.endsWith('/koreader')) return json(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
  if (path === DUPLICATES) return json(200, { duplicate: null })
  return new Response(null, { status: 303 })
}

let answer: Answer
let fetchSpy: MockInstance<typeof fetch>

const pathOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

beforeEach(() => {
  answer = acceptEverything
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = pathOf(input)
    return path.startsWith('/account/') ? answer(path, init) : realFetch(input, init)
  })
})

const requests = () => fetchSpy.mock.calls.map(([input, init]) => ({ path: pathOf(input), init }))

/** The requests the importer saves with, in order: not its question whether the reader has the book, which saves nothing. */
const sent = () => requests().filter((request) => request.path.startsWith('/account/') && request.path !== DUPLICATES)

/** What the importer asked of each book: whether the reader already has it. */
const asked = (): unknown[] =>
  requests()
    .filter((request) => request.path === DUPLICATES)
    .map((request) => JSON.parse(String(request.init?.body)))

const sentPaths = () => sent().map((request) => request.path)

/** The JSON body of the first request sent to `path`. */
function bodySentTo(path: string): unknown {
  const request = sent().find((candidate) => candidate.path === path)
  return request ? JSON.parse(String(request.init?.body)) : undefined
}

async function fixture(url: string, name: string, type = '') {
  return new File([await (await realFetch(url)).arrayBuffer()], name, { type })
}

const fieldNotes = () => fixture(fieldNotesUrl, 'field-notes.epub', 'application/epub+zip')
const gardenDiary = () => fixture(gardenDiaryUrl, 'garden-diary.md', 'text/markdown')
/** The garden diary with a series in its front matter, as a Markdown book may name one. */
const gardenSeries = async () => {
  const text = await (await realFetch(gardenDiaryUrl)).text()
  const named = text.replace('---\n', '---\nseries: Garden Year\nseries_index: 2\n')
  return new File([named], 'garden-diary.md', { type: 'text/markdown' })
}
const figures = () => fixture(figuresUrl, 'figures.epub', 'application/epub+zip')
const pdfPaper = () => fixture(pdfPaperUrl, 'pdf-paper.pdf', 'application/pdf')

/** An importer offered a file, with buttons to offer the next under a new key, or another under the same key. */
function Offering({ first, second, onBusy }: { first: File; second: File; onBusy?: (busy: boolean) => void }) {
  const [offered, setOffered] = useState({ file: first, key: 'gutenberg-1' })
  return (
    <StrictMode>
      <button type="button" onClick={() => setOffered({ file: second, key: 'gutenberg-2' })}>
        Offer the next
      </button>
      <button type="button" onClick={() => setOffered({ file: first, key: 'gutenberg-2' })}>
        Offer the same key
      </button>
      <BookImporter
        imageBytesUsed={0}
        limits={DEFAULT_LIMITS}
        onImported={async () => {}}
        offered={offered}
        onBusy={onBusy}
      />
    </StrictMode>
  )
}

function renderImporter(props: Partial<ComponentProps<typeof BookImporter>> = {}) {
  const onImported = vi.fn<(id: string, coverRefusal?: CoverRefusal) => Promise<void>>(async () => {})
  mount(<BookImporter imageBytesUsed={0} limits={DEFAULT_LIMITS} onImported={onImported} {...props} />)
  return onImported
}

/** The file input is visually hidden behind its label, and is a button named by that label to assistive tech. */
const picker = page.getByRole('button', { name: 'Choose book files' })
const review = page.getByRole('form', { name: 'Review before saving' })
const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
const chooseAnother = page.getByRole('button', { name: 'Choose another file' })
const alert = page.getByRole('alert')
const chapterTitle = (n: number) => page.getByRole('textbox', { name: `Chapter ${n} title` })
const chapterCount = () => page.getByRole('textbox', { name: /^Chapter \d+ title$/ }).elements().length

async function choose(file: File) {
  await userEvent.upload(picker, file)
}

/**
 * Drops files on the drop zone the way a browser does, with a DataTransfer that keeps the very File objects given,
 * so a test can stand in for their size or their reading. The zone is a plain div with no role: only the file input in
 * it is a control, so it is found by its test id.
 */
function drop(...files: File[]) {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  const zone = page.getByTestId('drop-zone').element()
  zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
}

/**
 * A file whose reading waits until the test lets it finish: read whole, as a PDF is, or by slices, as an EPUB is.
 * `reads` counts the whole reads and the slices read.
 */
function slowFile(file: File) {
  const gate = Promise.withResolvers<void>()
  let reads = 0
  const arrayBuffer = vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
    reads++
    await gate.promise
    return new Response(file).arrayBuffer()
  })
  const slice = file.slice.bind(file)
  vi.spyOn(file, 'slice').mockImplementation((start, end, type) => {
    const part = slice(start, end, type)
    const read = part.arrayBuffer.bind(part)
    part.arrayBuffer = async () => {
      reads++
      await gate.promise
      return read()
    }
    return part
  })
  return { arrayBuffer, reads: () => reads, finish: async () => gate.resolve() }
}

describe('BookImporter', () => {
  describe('choosing and reviewing a book', () => {
    it('offers one picker for books, named and described for assistive tech, before any file is chosen', async () => {
      renderImporter()

      await expect.element(picker).toHaveAttribute('type', 'file')
      await expect
        .element(picker)
        .toHaveAttribute(
          'accept',
          '.epub,.pdf,.md,.markdown,.zip,.txt,.html,.htm,.xhtml,.docx,.fb2,.fb2.zip,.mobi,.azw,.azw3',
        )
      await expect
        .element(picker)
        .toHaveAccessibleDescription(
          /Choose an EPUB, PDF, Markdown, text, HTML, Word \(\.docx\), FictionBook or DRM-free Kindle \(\.mobi, \.azw3\) file, or a ZIP of Markdown files, up to 100 MB, or drop it here\. The file is read in your browser and is not uploaded\./,
        )
      await expect
        .element(picker)
        .toHaveAccessibleDescription(
          expect.stringContaining(
            'Choose several to import them one after another, as they are. Choose one to review it first.',
          ),
        )
      await expect.element(picker).toHaveAccessibleDescription(expect.stringContaining(problemText(problem('off'))))
      await expect.element(alert).not.toBeInTheDocument()
      await expect.element(review).not.toBeInTheDocument()
    })

    it('shows that it is reading, then the EPUB’s details and chapters for review', async () => {
      renderImporter()
      const file = await fieldNotes()
      const reading = slowFile(file)
      drop(file)

      const status = page.getByRole('status')
      await expect.element(status).toHaveTextContent('Reading the file…')
      await expect.element(picker).not.toBeInTheDocument()
      /** A second drop while one file is being read is ignored. */
      drop(await gardenDiary())
      await reading.finish()

      await expect.element(review).toBeVisible()
      /** An EPUB is read by slices, never whole, so its narration's audio stays on disk. */
      expect(reading.arrayBuffer).not.toHaveBeenCalled()
      expect(reading.reads()).toBeGreaterThan(0)
      await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Field Notes')
      await expect.element(page.getByRole('textbox', { name: 'Author' })).toHaveValue('Ada Tester')
      await expect.element(page.getByRole('textbox', { name: 'Language' })).toHaveValue('en')
      await expect.element(page.getByRole('textbox', { name: 'ISBN' })).toHaveValue('9780141439518')
      await expect.element(page.getByRole('textbox', { name: 'Publisher' })).toHaveValue('Tester Press')
      await expect.element(page.getByRole('textbox', { name: 'Year' })).toHaveValue('2019')
      await expect.element(page.getByRole('group', { name: 'Chapters (4)' })).toBeVisible()
      await expect.element(chapterTitle(1)).toHaveValue('Getting Started')
      await expect.element(chapterTitle(4)).toHaveValue('Final Words')
      /** Plain text under the cover, saying where the cover came from; it has no role of its own. */
      await expect.element(page.getByText('From the book’s file')).toBeVisible()
      await expect.element(page.getByRole('button', { name: 'Merge chapter 1 into the one before' })).toBeDisabled()
      expect(sent()).toEqual([])
    })

    it.each([
      { kind: 'Markdown file', open: gardenDiary, title: 'Garden Diary', chapters: 3 },
      {
        kind: 'ZIP of Markdown files',
        open: () => fixture(teamHandbookUrl, 'team-handbook.zip', 'application/zip'),
        title: 'Team Handbook',
        chapters: 3,
      },
      {
        kind: 'plain text file',
        open: async () => {
          const chapter = (n: string) => `CHAPTER ${n}\n\n${'word '.repeat(150)}\n\n`
          return new File([`${chapter('I')}${chapter('II')}${chapter('III')}`], 'old-tale.txt', { type: 'text/plain' })
        },
        title: 'old tale',
        chapters: 3,
      },
    ])('reads a $kind into the same review', async ({ open, title, chapters }) => {
      renderImporter()
      await choose(await open())

      await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue(title)
      expect(chapterCount()).toBe(chapters)
    })

    it('reads a Word document’s details, chapters and picture into the review', async () => {
      renderImporter()
      await choose(
        await fixture(
          fieldNotesDocxUrl,
          'field-notes.docx',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ),
      )

      await expect.element(review).toBeVisible()
      await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Field Notes')
      await expect.element(page.getByRole('textbox', { name: 'Author' })).toHaveValue('Ada Tester')
      await expect.element(page.getByRole('group', { name: 'Chapters (4)' })).toBeVisible()
      await expect.element(chapterTitle(1)).toHaveValue('Getting Started')
      await expect.element(page.getByText('1 picture', { exact: true })).toBeVisible()
    })

    it('reads a Kindle book’s chapters into the review, and links it to no file for KOReader', async () => {
      const onImported = renderImporter()
      const chapter = (title: string) => ({ html: `<p><b>${title}</b></p><p>Words.</p>`, toc: title })
      const sections = [chapter('Ebb'), chapter('Flood')]
      await choose(new File([makeMobi({ title: 'Tides', author: 'Ada Tester', sections })], 'tides.mobi'))

      await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Tides')
      await expect.element(page.getByRole('group', { name: 'Chapters (2)' })).toBeVisible()
      await expect.element(chapterTitle(2)).toHaveValue('Flood')

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalled())
      expect(sentPaths().filter((path) => path.endsWith('/koreader'))).toEqual([])
    })

    it('has no accessibility problems in the review', async () => {
      renderImporter()
      await choose(await fieldNotes())
      await expect.element(review).toBeVisible()
      await expectNoAxeViolations()
    })

    it('previews a chapter as the reader would see it', async () => {
      renderImporter()
      await choose(await fieldNotes())

      const previewButton = page.getByRole('button', { name: 'Preview chapter 2' })
      await previewButton.click()
      await expect.element(previewButton).toHaveAttribute('aria-pressed', 'true')
      const preview = page.getByRole('region', { name: /^Preview: chapter 2, page 1 of \d+$/ })
      await expect.element(preview).toBeVisible()
      await expect.element(preview).toMatchTextContent('Second thoughts arrive.')
      /** The fixture's script and handlers are rendered as nothing, and its escaped tags as text. */
      await expect.element(preview).toMatchTextContent('Safe link text <b>not bold</b>.')
      expect(preview.element().querySelector('script, [onerror]')).toBeNull()

      await previewButton.click()
      await expect.element(preview).not.toBeInTheDocument()
    })

    it('previews a right-to-left book’s chapter right to left', async () => {
      renderImporter()
      await choose(await fieldNotes())
      await page.getByRole('button', { name: 'Preview chapter 1' }).click()
      const text = () =>
        page
          .getByRole('region', { name: /^Preview: chapter 1/ })
          .element()
          .querySelector('[lang]')
      expect(text()?.getAttribute('dir')).toBe('ltr')
      await page.getByRole('textbox', { name: 'Language' }).fill('he')
      await vi.waitFor(() => expect(text()?.getAttribute('dir')).toBe('rtl'))
    })

    it('saves the book: starts it, uploads its cover and chapters in order, finishes it, then hands over the id', async () => {
      const finishing = Promise.withResolvers<Response>()
      answer = (path, init) => (path.endsWith('/finish') ? finishing.promise : acceptEverything(path, init))
      const onImported = renderImporter()
      const file = await fieldNotes()
      await choose(file)
      await expect.element(page.getByText('From the book’s file')).toBeVisible()

      await saveButton.click()

      await expect.element(page.getByRole('status')).toHaveTextContent('Saving chapter 4 of 4…')
      await expect.element(saveButton).toBeDisabled()
      await expect.element(chooseAnother).toBeDisabled()
      await expect.element(page.getByRole('textbox', { name: 'Title' })).toBeDisabled()
      expect(onImported).not.toHaveBeenCalled()
      finishing.resolve(json(200, { ok: true }))

      /** The file it was read from goes with the id, so the page knows which offered file was imported. */
      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, file, undefined))
      expect(sentPaths()).toEqual([
        '/account/books/new',
        `/account/books/${BOOK_ID}/cover?source=epub`,
        `/account/books/${BOOK_ID}/chapters/0`,
        `/account/books/${BOOK_ID}/chapters/1`,
        `/account/books/${BOOK_ID}/chapters/2`,
        `/account/books/${BOOK_ID}/chapters/3`,
        `/account/books/${BOOK_ID}/finish`,
        `/account/books/${BOOK_ID}/koreader`,
        /** It has an ISBN and no series, which the lookup may give it. */
        `/account/books/${BOOK_ID}/fill-details`,
      ])
      expect(bodySentTo('/account/books/new')).toEqual({
        title: 'Field Notes',
        author: 'Ada Tester',
        language: 'en',
        chapterCount: 4,
        description: expect.stringContaining('lighthouse'),
        isbn: '9780141439518',
        publisher: 'Tester Press',
        publishedYear: 2019,
        series: null,
        seriesNumber: null,
        images: { count: 0, bytes: 0 },
        pageProgression: null,
        textDirection: null,
      })
      expect(bodySentTo(`/account/books/${BOOK_ID}/chapters/0`)).toMatchObject({ title: 'Getting Started' })
    })

    it('links an imported EPUB to its file for KOReader, with both fingerprints and its spine map', async () => {
      const file = await fieldNotes()
      const bytes = new Uint8Array(await file.arrayBuffer())
      const onImported = renderImporter()
      await choose(file)
      await chapterTitle(3).fill('An Interlude')

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined))
      expect(bodySentTo(`/account/books/${BOOK_ID}/koreader`)).toEqual({
        partialMd5: partialMd5(bytes),
        nameMd5: nameMd5('field-notes.epub'),
        format: 'epub',
        fragments: [0, 0, 1, 2, 3],
        chapters: ['Getting Started', 'Second Thoughts', 'An Interlude', 'Final Words'],
      })
    })

    it('links no Markdown book, which KOReader doesn’t open', async () => {
      const onImported = renderImporter()
      await choose(await gardenDiary())

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalled())
      expect(sentPaths().filter((path) => path.endsWith('/koreader'))).toEqual([])
    })

    it('opens the book when its link fails', async () => {
      answer = (path, init) =>
        path.endsWith('/koreader') ? json(500, { error: 'failed' }) : acceptEverything(path, init)
      const onImported = renderImporter()
      await choose(await fieldNotes())

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined))
      expect(sentPaths()).toContain(`/account/books/${BOOK_ID}/koreader`)
    })

    it('saves the details and chapters as the reader edited them', async () => {
      const onImported = renderImporter()
      await choose(await fieldNotes())
      await expect.element(page.getByText('From the book’s file')).toBeVisible()

      await page.getByRole('textbox', { name: 'Title' }).fill('Field Notes, Revised')
      await page.getByRole('textbox', { name: 'Author' }).fill('Ada Q. Tester')
      await page.getByRole('textbox', { name: 'Language' }).fill('en-GB')
      await page.getByRole('textbox', { name: 'Publisher' }).fill('Harbour Books')
      await page.getByRole('textbox', { name: 'Year' }).fill('2024')
      const description = page.getByRole('textbox', { name: 'Description' })
      await description.fill('A keeper’s notes.')
      await expect.element(description).toHaveAccessibleDescription('17 of 4,000')
      await chapterTitle(1).fill('Beginnings')
      await page.getByRole('button', { name: 'Merge chapter 3 into the one before' }).click()
      await page.getByRole('button', { name: 'Drop chapter 3' }).click()
      await page.getByRole('button', { name: 'Use the generated cover' }).click()
      await expect.element(page.getByText('Generated from the title')).toBeVisible()
      await expect.element(page.getByRole('group', { name: 'Chapters (2)' })).toBeVisible()

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined))
      expect(sentPaths()).not.toContain(`/account/books/${BOOK_ID}/cover?source=epub`)
      expect(bodySentTo('/account/books/new')).toMatchObject({
        title: 'Field Notes, Revised',
        author: 'Ada Q. Tester',
        language: 'en-GB',
        publisher: 'Harbour Books',
        chapterCount: 2,
        description: 'A keeper’s notes.',
        publishedYear: 2024,
      })
      expect(bodySentTo(`/account/books/${BOOK_ID}/chapters/0`)).toMatchObject({ title: 'Beginnings' })
      expect(bodySentTo(`/account/books/${BOOK_ID}/chapters/1`)).toMatchObject({ title: 'Second Thoughts' })
    })

    it('fills Series and Number from the file, and sends them', async () => {
      const onImported = renderImporter()
      await choose(await gardenSeries())
      await expect.element(page.getByRole('textbox', { name: 'Series', exact: true })).toHaveValue('Garden Year')
      await expect.element(page.getByRole('textbox', { name: 'Number in series' })).toHaveValue('2')

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalled())
      expect(bodySentTo('/account/books/new')).toMatchObject({ series: 'Garden Year', seriesNumber: 2 })
    })

    it('sends a right-to-left direction for a Hebrew Markdown file with no language set', async () => {
      const onImported = renderImporter()
      const hebrew = 'זהו טקסט עברי ארוך מספיק כדי לקרוא את כיוונו מן האותיות בלבד בלי שום תג שפה בקובץ'
      await choose(new File([`# פרק ראשון\n\n${hebrew}\n`], 'hebrew.md', { type: 'text/markdown' }))
      await page.getByRole('textbox', { name: 'Author' }).fill('Lea Goldberg')

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalled())
      expect(bodySentTo('/account/books/new')).toMatchObject({
        language: 'en',
        pageProgression: null,
        textDirection: 'rtl',
      })
    })

    it('sends the series and number as the reader writes them, and marks a number that isn’t one', async () => {
      const onImported = renderImporter()
      await choose(await fieldNotes())
      const series = page.getByRole('textbox', { name: 'Series', exact: true })
      const number = page.getByRole('textbox', { name: 'Number in series' })
      await expect.element(series).toHaveValue('')
      await series.fill('Field Guides')
      await number.fill('Book 3')
      await expect.element(number).toHaveAttribute('aria-invalid', 'true')
      await expect.element(number).toHaveAccessibleDescription('Write a number, such as 2 or 1.5.')
      await number.fill('1.5')
      await expect.element(number).not.toHaveAttribute('aria-invalid')

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalled())
      expect(bodySentTo('/account/books/new')).toMatchObject({ series: 'Field Guides', seriesNumber: 1.5 })
    })

    it('won’t save while the number in series isn’t a number, as with a bad ISBN', async () => {
      const onImported = renderImporter()
      await choose(await fieldNotes())
      await page.getByRole('textbox', { name: 'Series', exact: true }).fill('Field Guides')
      await page.getByRole('textbox', { name: 'Number in series' }).fill('Book 3')

      await saveButton.click()

      await expect.element(saveButton).toBeEnabled()
      expect(sentPaths()).not.toContain('/account/books/new')
      expect(onImported).not.toHaveBeenCalled()
    })

    it('uploads the book’s pictures, and says which it leaves out and why', async () => {
      const onImported = renderImporter()
      await choose(await figures())

      /** A summary line under the chapters' legend, with no role of its own. */
      await expect.element(page.getByText('3 pictures · 2 left out')).toBeVisible()
      /** A disclosure's summary has no ARIA role to find it by, so it is found by its text. */
      await page.getByText('Why?').click()
      const reasons = page.getByTestId('picture-summary').getByRole('listitem')
      await expect.element(reasons.nth(0)).toHaveTextContent('1 from the web (Folio doesn’t fetch them)')
      await expect.element(reasons.nth(1)).toHaveTextContent('1 couldn’t be read')

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined))
      const pictures = sent().filter((request) => /\/images\/\d+$/.test(request.path))
      expect(pictures.map((request) => request.path).sort()).toEqual([
        `/account/books/${BOOK_ID}/images/1`,
        `/account/books/${BOOK_ID}/images/2`,
        `/account/books/${BOOK_ID}/images/3`,
      ])
      expect(pictures.every((request) => request.init?.body instanceof Blob)).toBe(true)
      expect(bodySentTo('/account/books/new')).toMatchObject({ images: { count: 3 } })
    })

    it('leaves out the pictures that don’t fit the room left in the library', async () => {
      renderImporter({ imageBytesUsed: DEFAULT_LIMITS.userPictureBytes - 1 })
      await choose(await figures())

      await expect.element(page.getByText('0 pictures · 5 left out')).toBeVisible()
      await page.getByText('Why?').click()
      await expect
        .element(page.getByRole('listitem').filter({ hasText: 'past the room left in your library' }))
        .toHaveTextContent('3 past the room left in your library (1 KB of 250 MB)')
    })

    it('keeps the preview on its chapter as chapters before it change, and closes it when its chapter goes', async () => {
      renderImporter()
      await choose(await fieldNotes())
      await page.getByRole('button', { name: 'Preview chapter 3' }).click()
      await expect
        .element(page.getByRole('region', { name: /^Preview: chapter 3,/ }))
        .toMatchTextContent('A Short Interlude')

      await page.getByRole('button', { name: 'Drop chapter 1' }).click()
      const moved = page.getByRole('region', { name: /^Preview: chapter 2,/ })
      await expect.element(moved).toMatchTextContent('A Short Interlude')
      await expect
        .element(page.getByRole('button', { name: 'Preview chapter 2' }))
        .toHaveAttribute('aria-pressed', 'true')

      await page.getByRole('button', { name: 'Drop chapter 3' }).click()
      await expect.element(moved).toMatchTextContent('A Short Interlude')

      await page.getByRole('button', { name: 'Drop chapter 2' }).click()
      await expect.element(page.getByRole('region', { name: /^Preview:/ })).not.toBeInTheDocument()
    })

    it('saves the reader’s own cover image in place of the file’s', async () => {
      const onImported = renderImporter()
      await choose(await gardenDiary())
      /** Plain text under the cover, saying where the cover came from; it has no role of its own. */
      await expect.element(page.getByText('Generated from the title')).toBeVisible()

      await userEvent.upload(
        page.getByRole('button', { name: 'Choose an image…' }),
        await fixture(coverJpgUrl, 'cover.jpg', 'image/jpeg'),
      )

      await expect.element(page.getByText('Your image')).toBeVisible()
      await saveButton.click()
      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined))
      const cover = sent().find((request) => request.path.includes('/cover'))
      expect(cover?.path).toBe(`/account/books/${BOOK_ID}/cover?source=upload`)
      expect(cover?.init?.body).toBeInstanceOf(Blob)
    })

    it('says when the chosen cover image can’t be read, and keeps the generated cover', async () => {
      renderImporter()
      await choose(await gardenDiary())

      await userEvent.upload(
        page.getByRole('button', { name: 'Choose an image…' }),
        await fixture(notAnImageUrl, 'not-an-image.jpg', 'image/jpeg'),
      )

      await expect.element(alert).toHaveTextContent(en(IMAGE_PROBLEMS.unreadable))
      await expect.element(page.getByText('Generated from the title')).toBeVisible()
      await expect.element(page.getByRole('button', { name: 'Use the generated cover' })).not.toBeInTheDocument()
    })

    it('reads a PDF, says how it read it, and reads it again with a correction', async () => {
      renderImporter()
      await choose(await pdfPaper())

      const howRead = page.getByRole('region', { name: 'How the PDF was read' })
      await expect.element(howRead).toBeVisible()
      await expect.element(review).toBeVisible()
      expect(chapterCount()).toBe(5)
      await expect.element(page.getByText('2 pictures', { exact: true })).toBeVisible()

      await howRead.getByRole('combobox', { name: 'Read Geist-Bold, 18pt as' }).selectOptions('Leave out')

      await expect.element(howRead).not.toHaveAttribute('aria-busy')
      await expect.element(howRead.getByRole('combobox', { name: 'Read Geist-Bold, 18pt as' })).toHaveValue('drop')
      expect(chapterCount()).toBeGreaterThan(0)
    }, 30_000)

    it('links an imported PDF to its file for KOReader, with its page count', async () => {
      const file = await pdfPaper()
      const bytes = new Uint8Array(await file.arrayBuffer())
      const onImported = renderImporter()
      await choose(file)
      await expect.element(review).toBeVisible()

      await page.getByRole('textbox', { name: 'Author' }).fill('Ada Tester')

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalled(), { timeout: 10_000 })
      expect(bodySentTo(`/account/books/${BOOK_ID}/koreader`)).toEqual({
        partialMd5: partialMd5(bytes),
        nameMd5: nameMd5('pdf-paper.pdf'),
        format: 'pdf',
        pdfPages: 4,
      })
    }, 30_000)
  })

  describe('a book the reader already has', () => {
    const HAD = { id: 'had-1', title: 'Old Field Notes', author: 'Ada Archer', by: 'file' as const }
    const notice = page.getByTestId('import-duplicate')
    const importAnyway = page.getByRole('button', { name: 'Import anyway' })
    const title = page.getByRole('textbox', { name: 'Title' })

    const answerDuplicate = (reply: () => Response | Promise<Response>) => {
      answer = (path, init) => (path === DUPLICATES ? reply() : acceptEverything(path, init))
    }
    const alreadyHas = (duplicate: object = HAD) => answerDuplicate(() => json(200, { duplicate }))

    it('says so once the file is read, links to the book they have, and still imports a second copy', async () => {
      alreadyHas()
      const onImported = renderImporter()
      const file = await fieldNotes()
      await choose(file)

      await expect
        .element(notice)
        .toHaveTextContent('You already have this file: “Old Field Notes” by Ada Archer. Open it')
      await expect.element(notice).toHaveAttribute('role', 'status')
      await expect
        .element(notice.getByRole('link', { name: 'Open it' }))
        .toHaveAttribute('href', '/account/books/had-1')
      expect(asked()).toEqual([
        {
          partialMd5: partialMd5(new Uint8Array(await file.arrayBuffer())),
          isbn: '9780141439518',
          title: 'Field Notes',
          author: 'Ada Tester',
        },
      ])
      await expect.element(saveButton).not.toBeInTheDocument()
      await expect.element(importAnyway).toHaveAccessibleDescription(expect.stringContaining('Old Field Notes'))
      await expect.element(page.getByText(/Nothing is saved until you choose Import anyway\./)).toBeVisible()
      expect(sent()).toEqual([])

      await importAnyway.click()
      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, file, undefined))
    })

    it.each([
      { by: 'isbn', text: 'You already have a book with this ISBN: “Old Field Notes” by Ada Archer. Open it' },
      { by: 'title', text: 'You already have “Old Field Notes” by Ada Archer. Open it' },
    ])('says how it was found: $by', async ({ by, text }) => {
      alreadyHas({ ...HAD, by })
      renderImporter()
      await choose(await fieldNotes())
      await expect.element(notice).toHaveTextContent(text)
    })

    it('asks about a PDF by its fingerprint, and about other files by what they say of the book', async () => {
      renderImporter()
      const pdf = await pdfPaper()
      await choose(pdf)
      await expect.element(review).toBeVisible()
      await vi.waitFor(() => expect(asked()).toHaveLength(1))
      expect(asked()[0]).toMatchObject({ partialMd5: partialMd5(new Uint8Array(await pdf.arrayBuffer())) })
      await chooseAnother.click()

      await choose(await gardenDiary())
      await vi.waitFor(() => expect(asked()).toHaveLength(2))
      expect(asked()[1]).toMatchObject({ partialMd5: null, title: 'Garden Diary' })
      await chooseAnother.click()

      const sections = [{ html: '<p><b>Ebb</b></p><p>Words.</p>', toc: 'Ebb' }]
      await choose(new File([makeMobi({ title: 'Tides', author: 'Ada Tester', sections })], 'tides.mobi'))
      await vi.waitFor(() => expect(asked()).toHaveLength(3))
      expect(asked()[2]).toMatchObject({ partialMd5: null, title: 'Tides', author: 'Ada Tester' })
    }, 30_000)

    it('shows no notice for a book they don’t have, and doesn’t ask again as the title is edited', async () => {
      renderImporter()
      await choose(await fieldNotes())
      await title.fill('Field Notes, Revised')
      await expect.element(saveButton).toBeEnabled()
      await expect.element(notice).not.toBeInTheDocument()
      expect(asked()).toHaveLength(1)
    })

    it('keeps the notice as the reader edits the details', async () => {
      alreadyHas()
      renderImporter()
      await choose(await fieldNotes())
      await expect.element(notice).toBeVisible()
      await title.fill('Field Notes, Revised')
      await expect.element(title).toHaveValue('Field Notes, Revised')
      await expect.element(notice).toBeVisible()
    })

    it('imports the book when the check fails, with no notice', async () => {
      const checked = vi.fn(() => json(500, { error: 'failed' }))
      answerDuplicate(checked)
      const onImported = renderImporter()
      await choose(await fieldNotes())
      await vi.waitFor(() => expect(checked).toHaveBeenCalled())
      await saveButton.click()
      await vi.waitFor(() => expect(onImported).toHaveBeenCalled())
      await expect.element(notice).not.toBeInTheDocument()
    })

    it('drops an answer about a file the reader has since changed for another', async () => {
      const first = Promise.withResolvers<Response>()
      const replies = [first.promise, Promise.resolve(json(200, { duplicate: null }))]
      answerDuplicate(() => replies.shift() ?? json(200, { duplicate: null }))
      renderImporter()
      await choose(await fieldNotes())
      await expect.element(title).toHaveValue('Field Notes')
      await chooseAnother.click()
      await choose(await gardenDiary())
      await expect.element(title).toHaveValue('Garden Diary')
      first.resolve(json(200, { duplicate: HAD }))
      await vi.waitFor(() => expect(asked()).toHaveLength(2))
      await new Promise((resolve) => setTimeout(resolve, 50))
      await expect.element(notice).not.toBeInTheDocument()
    })

    it('forgets the last file’s notice when another file is chosen', async () => {
      const replies = [json(200, { duplicate: HAD }), json(200, { duplicate: null })]
      answerDuplicate(() => replies.shift() ?? json(200, { duplicate: null }))
      renderImporter()
      await choose(await fieldNotes())
      await expect.element(notice).toBeVisible()
      await chooseAnother.click()
      await choose(await gardenDiary())
      await expect.element(title).toHaveValue('Garden Diary')
      await expect.element(notice).not.toBeInTheDocument()
      await expect.element(saveButton).toBeVisible()
    })

    it('still shows an answer that came while a save that failed was running', async () => {
      const checking = Promise.withResolvers<Response>()
      const starting = Promise.withResolvers<Response>()
      answer = (path, init) => {
        if (path === DUPLICATES) return checking.promise
        return path === '/account/books/new' ? starting.promise : acceptEverything(path, init)
      }
      renderImporter()
      await choose(await fieldNotes())
      await saveButton.click()
      await expect.element(title).toBeDisabled()
      checking.resolve(json(200, { duplicate: HAD }))
      await expect.element(notice).toBeVisible()
      starting.resolve(json(500, { error: 'failed' }))
      await expect.element(title).toBeEnabled()
      await expect.element(notice).toBeVisible()
      await expect.element(importAnyway).toBeEnabled()
    })
  })

  describe('when the file can’t be used', () => {
    it.each([
      {
        problemName: 'is not a kind it reads',
        file: () => new File(['old words'], 'notes.doc', { type: 'application/msword' }),
        message: 'Choose an EPUB, PDF, Markdown, text, HTML, Word, FictionBook or Kindle (MOBI, AZW3) file.',
      },
      {
        problemName: 'is broken',
        file: () => new File(['not a zip at all'], 'broken.epub', { type: 'application/epub+zip' }),
        message: /This file couldn’t be read: .+\./,
      },
      {
        problemName: 'is a Kindle book locked with DRM',
        file: () => new File([makeMobi({ sections: [{ html: '<p>Locked.</p>' }], encrypted: true })], 'novel.azw'),
        message: 'This Kindle book is locked with DRM, so Folio can’t read it. Only DRM-free files can be imported.',
      },
      {
        problemName: 'holds no text',
        file: () => new File(['---\ntitle: Empty\n---\n'], 'empty.md', { type: 'text/markdown' }),
        message: 'No text was found in this file.',
      },
      {
        problemName: 'is a scanned PDF',
        file: () => fixture(pdfScannedUrl, 'pdf-scanned.pdf', 'application/pdf'),
        message: PDF_SCANNED,
      },
    ])(
      'says so when the file $problemName, and lets the reader choose again',
      async ({ file, message }) => {
        renderImporter()
        await choose(await file())

        await expect.element(alert).toMatchTextContent(message)
        await expect.element(picker).toBeEnabled()
        await expect
          .element(picker)
          .toHaveAccessibleDescription(typeof message === 'string' ? expect.stringContaining(message) : message)
        await expect.element(review).not.toBeInTheDocument()

        await choose(await gardenDiary())
        await expect.element(review).toBeVisible()
        await expect.element(alert).not.toBeInTheDocument()
      },
      20_000,
    )

    it('marks the drop zone while a file is dragged over it', async () => {
      renderImporter()
      /** The zone is a plain div with no role, so it is found by its test id; the highlight is only a visual cue. */
      const zone = page.getByTestId('drop-zone')

      zone.element().dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true }))
      await expect.element(zone).toHaveClass('border-accent')
      zone.element().dispatchEvent(new DragEvent('dragleave', { bubbles: true }))
      await expect.element(zone).not.toHaveClass('border-accent')
    })

    it('refuses a file over 100 MB before reading it', async () => {
      renderImporter()
      const huge = new File(['x'], 'huge.md', { type: 'text/markdown' })
      Object.defineProperty(huge, 'size', { value: MAX_SOURCE_BYTES + 1 })
      const arrayBuffer = vi.spyOn(huge, 'arrayBuffer')
      drop(huge)

      await expect.element(alert).toHaveTextContent('The file is larger than 100 MB.')
      expect(arrayBuffer).not.toHaveBeenCalled()
    })

    it('refuses a new book when the library already holds its limit', async () => {
      renderImporter({ bookCount: DEFAULT_LIMITS.books })
      const file = await fieldNotes()
      const arrayBuffer = vi.spyOn(file, 'arrayBuffer')
      drop(file)

      await expect.element(alert).toHaveTextContent(bookQuotaText(DEFAULT_LIMITS.books))
      expect(arrayBuffer).not.toHaveBeenCalled()
      await expect.element(review).not.toBeInTheDocument()
    })

    it('says audiobooks are off when they are, and that books and audio can’t be picked together', async () => {
      renderImporter()
      drop(new File(['audio'], 'story.m4b', { type: 'audio/mp4' }))
      await expect.element(alert).toHaveTextContent(problemText(problem('off')))

      drop(await gardenDiary(), new File(['audio'], 'track-01.mp3', { type: 'audio/mpeg' }))
      await expect.element(alert).toHaveTextContent(problemText(problem('mixed')))
    })

    it('hands audio to the audiobook importer when audiobooks are on, and comes back with its problem', async () => {
      renderImporter({ audiobooks: true })
      await expect
        .element(picker)
        .toHaveAttribute(
          'accept',
          '.epub,.pdf,.md,.markdown,.zip,.txt,.html,.htm,.xhtml,.docx,.fb2,.fb2.zip,.mobi,.azw,.azw3,.m4b,.mp3',
        )
      await expect.element(picker).toHaveAccessibleDescription(/An audiobook is one M4B file/)
      await expect
        .element(picker)
        .toHaveAccessibleDescription(
          /An EPUB with its own narration may be larger, up to your audiobook limit, and its narration is uploaded as an audiobook\./,
        )

      drop(new File(['not really audio'], 'story.m4b', { type: 'audio/mp4' }))

      await expect.element(alert).toHaveTextContent(problemText({ code: 'type', type: null }))
      await expect.element(picker).toBeVisible()
    })
  })

  describe('opened with a file shared to Folio', () => {
    /** Strict mode runs effects twice, as development builds do, so a shared file must still be read once. */
    function renderShared(props: Partial<ComponentProps<typeof BookImporter>>) {
      const onImported = vi.fn<(id: string, coverRefusal?: CoverRefusal) => Promise<void>>(async () => {})
      mount(
        <StrictMode>
          <BookImporter imageBytesUsed={0} limits={DEFAULT_LIMITS} onImported={onImported} {...props} />
        </StrictMode>,
      )
    }

    it('goes straight to the review of a shared EPUB, reading it by slices', async () => {
      const file = await fieldNotes()
      const arrayBuffer = vi.spyOn(file, 'arrayBuffer')
      const slice = vi.spyOn(file, 'slice')
      renderShared({ offered: { file, key: 'share' } })
      await expect.element(review).toBeVisible()
      await expect.element(chapterTitle(1)).toBeVisible()
      expect(arrayBuffer).not.toHaveBeenCalled()
      expect(slice).toHaveBeenCalled()
      expect(sentPaths()).toEqual([])
    })

    it('refuses a shared file over 100 MB with the usual message', async () => {
      const huge = new File(['x'], 'huge.md', { type: 'text/markdown' })
      Object.defineProperty(huge, 'size', { value: MAX_SOURCE_BYTES + 1 })
      renderShared({ offered: { file: huge, key: 'share' } })
      await expect.element(alert).toHaveTextContent('The file is larger than 100 MB.')
      await expect.element(picker).toBeVisible()
    })

    it('says the library is full when a file is shared at the book limit', async () => {
      const file = await fieldNotes()
      const arrayBuffer = vi.spyOn(file, 'arrayBuffer')
      renderShared({ offered: { file, key: 'share' }, bookCount: DEFAULT_LIMITS.books })
      await expect.element(alert).toHaveTextContent(bookQuotaText(DEFAULT_LIMITS.books))
      expect(arrayBuffer).not.toHaveBeenCalled()
    })

    it('reads a second file offered under a new key, and not one offered again under the same key', async () => {
      const first = await fieldNotes()
      const second = await gardenDiary()
      const firstRead = vi.spyOn(first, 'slice')
      mount(<Offering first={first} second={second} />)
      const title = page.getByRole('textbox', { name: 'Title' })
      await expect.element(title).toHaveValue('Field Notes')
      const readOnce = firstRead.mock.calls.length
      await page.getByRole('button', { name: 'Offer the next' }).click()
      await expect.element(title).toHaveValue('Garden Diary')
      await page.getByRole('button', { name: 'Offer the same key' }).click()
      await expect.element(title).toHaveValue('Garden Diary')
      expect(firstRead).toHaveBeenCalledTimes(readOnce)
    })

    it('holds a file offered while a book saves, says it is busy, and takes the file when the save ends', async () => {
      const finishing = Promise.withResolvers<Response>()
      answer = (path, init) => (path.endsWith('/finish') ? finishing.promise : acceptEverything(path, init))
      const onBusy = vi.fn<(busy: boolean) => void>()
      mount(<Offering first={await fieldNotes()} second={await gardenDiary()} onBusy={onBusy} />)
      const title = page.getByRole('textbox', { name: 'Title' })
      await expect.element(title).toHaveValue('Field Notes')
      expect(onBusy).toHaveBeenLastCalledWith(false)
      await saveButton.click()
      await expect.element(page.getByRole('status')).toHaveTextContent('Saving chapter 4 of 4…')
      expect(onBusy).toHaveBeenLastCalledWith(true)
      await page.getByRole('button', { name: 'Offer the next' }).click()
      await expect.element(page.getByRole('status')).toHaveTextContent('Saving chapter 4 of 4…')
      await expect.element(title).toHaveValue('Field Notes')
      finishing.resolve(json(500, { error: 'failed' }))
      await expect.element(title).toHaveValue('Garden Diary')
      expect(onBusy).toHaveBeenLastCalledWith(false)
    })

    it('says a shared file that is no longer kept is gone, over the picker', async () => {
      renderShared({ initialProblem: 'gone' })
      await expect.element(alert).toHaveTextContent(SHARED_FILE_GONE)
      expect(SHARED_FILE_GONE).toBe('That shared file is no longer here. Share it again, or choose it below.')
      await expect.element(picker).toBeVisible()
    })

    it('gives the usual over-100 MB message when every shared file was too large to keep', async () => {
      renderShared({ initialProblem: 'too-large' })
      await expect.element(alert).toHaveTextContent('The file is larger than 100 MB.')
    })
  })

  describe('when saving fails', () => {
    it.each([
      {
        refusal: 'the library is full',
        at: '/account/books/new',
        reply: () => json(409, { error: 'quota', max: 25 }),
        message: bookQuotaText(25),
      },
      {
        refusal: 'too many imports this hour',
        at: '/account/books/new',
        reply: () => json(429, { error: 'rate' }),
        message: IMPORT_PROBLEM_TEXT.rate(),
      },
      {
        refusal: 'the reader was signed out',
        at: '/account/books/new',
        reply: () => json(401, { error: 'signed-out' }),
        message: IMPORT_PROBLEM_TEXT['signed-out'],
      },
      {
        refusal: 'the server can’t be reached',
        at: '/account/books/new',
        reply: () => Promise.reject(new TypeError('Failed to fetch')),
        message: SAVE_FAILED,
      },
      {
        refusal: 'a chapter is too long',
        at: `/account/books/${BOOK_ID}/chapters/1`,
        reply: () => json(413, { error: 'request-too-large' }),
        message: IMPORT_PROBLEM_TEXT['request-too-large'],
      },
    ])('says so when $refusal, and keeps the review to try again', async ({ at, reply, message }) => {
      answer = (path, init) => (path === at ? reply() : acceptEverything(path, init))
      const onImported = renderImporter()
      await choose(await gardenDiary())

      await saveButton.click()

      await expect.element(alert).toHaveTextContent(message)
      await expect.element(review).toBeVisible()
      await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Garden Diary')
      await expect.element(saveButton).toBeEnabled()
      expect(onImported).not.toHaveBeenCalled()
    })

    it('discards the half-saved book when a step after the start is refused', async () => {
      answer = (path, init) =>
        path.endsWith('/finish') ? json(409, { error: 'incomplete' }) : acceptEverything(path, init)
      renderImporter()
      await choose(await gardenDiary())

      await saveButton.click()

      await expect.element(alert).toHaveTextContent(IMPORT_PROBLEM_TEXT.incomplete)
      const discard = sent().find((request) => request.path === '/account/books')
      expect(discard?.init?.method).toBe('POST')
      expect(String(discard?.init?.body)).toBe(new URLSearchParams({ intent: 'delete', id: BOOK_ID }).toString())
    })

    it('says a picture couldn’t be saved when the server refuses one', async () => {
      answer = (path, init) =>
        path.endsWith('/images/2') ? json(409, { error: 'quota', scope: 'user' }) : acceptEverything(path, init)
      const onImported = renderImporter()
      await choose(await figures())
      await expect.element(page.getByText('3 pictures · 2 left out')).toBeVisible()

      await saveButton.click()

      await expect.element(alert).toHaveTextContent(PICTURE_FAILED)
      expect(onImported).not.toHaveBeenCalled()
    })

    it('still imports the book when only its cover is refused, and says why', async () => {
      answer = (path, init) =>
        path.includes('/cover') ? json(422, { error: 'image', problem: 'small' }) : acceptEverything(path, init)
      const onImported = renderImporter()
      await choose(await fieldNotes())
      await expect.element(page.getByText('From the book’s file')).toBeVisible()

      await saveButton.click()

      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, 'small', expect.any(File), undefined))
    })

    it('marks a bad ISBN and saves nothing until it’s fixed', async () => {
      renderImporter()
      await choose(await gardenDiary())
      const isbn = page.getByRole('textbox', { name: 'ISBN' })

      await isbn.fill('123')

      await expect.element(isbn).toHaveAttribute('aria-invalid', 'true')
      await expect.element(isbn).toHaveAccessibleDescription(BAD_ISBN)
      await saveButton.click()
      await expect.element(alert).toHaveTextContent(BAD_ISBN)
      expect(sent()).toEqual([])
    })

    it('shows when every chapter has been dropped, and saves nothing', async () => {
      renderImporter()
      await choose(await gardenDiary())

      for (const n of [3, 2, 1]) await page.getByRole('button', { name: `Drop chapter ${n}` }).click()

      await expect.element(page.getByRole('group', { name: 'Chapters (0)' })).toBeVisible()
      /** Plain text in the chapters group, with no role of its own. */
      await expect.element(page.getByText('Every chapter has been dropped.')).toBeVisible()
      await expect.element(saveButton).toBeDisabled()
      expect(sent()).toEqual([])

      await chooseAnother.click()
      await expect.element(picker).toBeVisible()
      await expect.element(review).not.toBeInTheDocument()
    })
  })

  describe('importing several files', () => {
    /** The server accepting every import, giving each new book the next id: book-1, book-2 and so on. */
    function numberedBooks(): Answer {
      let n = 0
      return (path, init) => {
        if (path === '/account/books/new')
          return json(201, { id: `book-${++n}`, imageBytesLeft: DEFAULT_LIMITS.userPictureBytes })
        if (path.endsWith('/cover')) return json(200, { cover: { width: 600, height: 900 } })
        return acceptEverything(path, init)
      }
    }

    const queue = page.getByRole('list', { name: /^Importing \d+ books$/ })
    const rows = page.getByTestId('import-queue-row')
    const row = (fileName: string) => queue.getByRole('listitem').filter({ hasText: fileName })
    const summary = page.getByTestId('import-queue-summary')
    const stop = page.getByRole('button', { name: 'Stop after this book' })
    const retry = page.getByRole('button', { name: 'Try the rest again' })
    const importMore = page.getByRole('button', { name: 'Import more books' })
    const named = (name: string) => fixture(fieldNotesUrl, name, 'application/epub+zip')
    const starts = () => sentPaths().filter((path) => path === '/account/books/new' || path.endsWith('/finish'))

    /** Whether closing the tab would ask first, as the browser decides from a beforeunload handler. */
    const asksBeforeClosing = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

    it('imports three EPUBs one after another, without the review, and links each to its page', async () => {
      answer = numberedBooks()
      const onQueueDone = vi.fn()
      const onImported = renderImporter({ onQueueDone })
      await userEvent.upload(picker, [await named('one.epub'), await figures(), await named('three.epub')])

      await expect.element(page.getByRole('heading', { name: 'Importing 3 books' })).toHaveFocus()
      await expect.element(summary).toHaveTextContent('3 of 3 imported')
      await expect.element(summary).toHaveAttribute('role', 'status')
      expect(rows.elements().map((element) => element.dataset.key)).toEqual(['file-0', 'file-1', 'file-2'])
      for (const fileName of ['one.epub', 'figures.epub', 'three.epub'])
        await expect.element(row(fileName).getByTestId('import-queue-status')).toHaveTextContent('Imported')
      const opens = page.getByTestId('import-queue-open').elements()
      expect(opens.map((link) => link.getAttribute('href'))).toEqual([
        '/account/books/book-1',
        '/account/books/book-2',
        '/account/books/book-3',
      ])
      await expect.element(row('one.epub').getByRole('link', { name: 'Open Field Notes' })).toBeVisible()
      expect(starts()).toEqual([
        '/account/books/new',
        '/account/books/book-1/finish',
        '/account/books/new',
        '/account/books/book-2/finish',
        '/account/books/new',
        '/account/books/book-3/finish',
      ])
      expect(sentPaths().filter((path) => path.endsWith('/koreader'))).toEqual([
        '/account/books/book-1/koreader',
        '/account/books/book-2/koreader',
        '/account/books/book-3/koreader',
      ])
      expect(bodySentTo('/account/books/book-1/koreader')).toMatchObject({ nameMd5: nameMd5('one.epub') })
      await expect.element(review).not.toBeInTheDocument()
      await expect.element(stop).not.toBeInTheDocument()
      expect(onImported).not.toHaveBeenCalled()
      expect(onQueueDone).toHaveBeenCalledOnce()
      expect(asksBeforeClosing()).toBe(false)

      await importMore.click()
      await expect.element(picker).toBeVisible()
    }, 30_000)

    it('lists a file that can’t be read with its reason, and imports the others', async () => {
      answer = numberedBooks()
      renderImporter()
      const broken = new File(['not a zip at all'], 'broken.epub', { type: 'application/epub+zip' })
      await userEvent.upload(picker, [await named('one.epub'), broken, await gardenDiary()])

      await expect.element(summary).toHaveTextContent('2 of 3 imported')
      await expect
        .element(row('broken.epub').getByTestId('import-queue-status'))
        .toMatchTextContent(/^This file couldn’t be read: .+\.$/)
      await expect.element(row('garden-diary.md').getByTestId('import-queue-status')).toHaveTextContent('Imported')
    }, 30_000)

    it('skips a file of a book the reader already has, and links to the one they have', async () => {
      const accept = numberedBooks()
      answer = (path, init) => {
        if (path !== DUPLICATES) return accept(path, init)
        const { title } = JSON.parse(String(init?.body)) as { title: string }
        const had = { id: 'had-1', title: 'Field Notes, First Printing', author: 'Ada Tester', by: 'isbn' }
        return json(200, { duplicate: title === 'Field Notes' ? had : null })
      }
      renderImporter()
      await userEvent.upload(picker, [await named('one.epub'), await gardenDiary()])

      await expect.element(summary).toHaveTextContent('1 of 2 imported, 1 already in your library')
      const had = row('one.epub')
      await expect.element(had.getByTestId('import-queue-status')).toHaveTextContent('Already in your library')
      await expect
        .element(had.getByRole('link', { name: 'Open it: Field Notes, First Printing' }))
        .toHaveAttribute('href', '/account/books/had-1')
      await expect.element(row('garden-diary.md').getByTestId('import-queue-status')).toHaveTextContent('Imported')
      expect(sentPaths().filter((path) => path === '/account/books/new')).toHaveLength(1)
    }, 30_000)

    it('holds the rest at the hourly limit with the time, and tries them again', async () => {
      const retryAt = '2026-12-04T14:32:00.000Z'
      const accept = numberedBooks()
      let starts = 0
      answer = (path, init) =>
        path === '/account/books/new' && ++starts === 2 ? json(429, { error: 'rate', retryAt }) : accept(path, init)
      renderImporter()
      await userEvent.upload(picker, [await named('one.epub'), await named('two.epub'), await named('three.epub')])

      await expect.element(retry).toBeVisible()
      await expect.element(summary).toHaveTextContent('1 of 3 imported')
      for (const fileName of ['two.epub', 'three.epub'])
        await expect
          .element(row(fileName).getByTestId('import-queue-status'))
          .toHaveTextContent(IMPORT_PROBLEM_TEXT.rate(retryAt))
      await expect.element(importMore).toBeVisible()

      const finishing = Promise.withResolvers<Response>()
      answer = (path, init) => (path === '/account/books/book-2/finish' ? finishing.promise : accept(path, init))
      await retry.click()
      await expect.element(stop).toHaveFocus()
      finishing.resolve(json(200, { ok: true }))
      await expect.element(summary).toHaveTextContent('3 of 3 imported')
      await expect.element(retry).not.toBeInTheDocument()
      await expect.element(importMore).toHaveFocus()
    }, 30_000)

    it('stops after the book being saved, leaving the rest waiting, and asks before the tab closes while it runs', async () => {
      const accept = numberedBooks()
      const finishing = Promise.withResolvers<Response>()
      answer = (path, init) => (path === '/account/books/book-1/finish' ? finishing.promise : accept(path, init))
      renderImporter()
      await userEvent.upload(picker, [await named('one.epub'), await named('two.epub'), await named('three.epub')])

      await expect.element(row('one.epub').getByTestId('import-queue-status')).toMatchTextContent(/^Saving chapter/)
      expect(asksBeforeClosing()).toBe(true)
      await stop.click()
      await expect.element(page.getByRole('button', { name: 'Stopping after this book…' })).toBeVisible()
      finishing.resolve(json(200, { ok: true }))

      await expect.element(importMore).toBeVisible()
      await expect.element(row('one.epub').getByTestId('import-queue-status')).toHaveTextContent('Imported')
      for (const fileName of ['two.epub', 'three.epub'])
        await expect.element(row(fileName).getByTestId('import-queue-status')).toHaveTextContent('Waiting')
      expect(sentPaths().filter((path) => path === '/account/books/new')).toHaveLength(1)
      expect(asksBeforeClosing()).toBe(false)
      await expect.element(importMore).toHaveFocus()
    }, 30_000)

    it('imports a PDF in the queue as it was first read', async () => {
      answer = numberedBooks()
      renderImporter()
      await userEvent.upload(picker, [await pdfPaper(), await named('one.epub')])

      await expect.element(summary).toHaveTextContent('2 of 2 imported')
      expect(sentPaths().filter((path) => path === '/account/books/new')).toHaveLength(2)
      /** The PDF names no author, so its title alone isn't asked about: it would be skipped for any book called that. */
      expect(asked()).toMatchObject([
        { partialMd5: expect.any(String), isbn: null, title: '', author: '' },
        { partialMd5: expect.any(String), isbn: '9780141439518', title: 'Field Notes', author: 'Ada Tester' },
      ])
    }, 60_000)

    it('queues several files dropped together', async () => {
      answer = numberedBooks()
      renderImporter()
      drop(await named('one.epub'), await gardenDiary())

      await expect.element(page.getByRole('heading', { name: 'Importing 2 books' })).toBeVisible()
      await expect.element(summary).toHaveTextContent('2 of 2 imported')
    }, 30_000)

    it('imports a Kindle book in the queue, with its cover, and links it to no file for KOReader', async () => {
      answer = numberedBooks()
      renderImporter()
      drop(await fixture(fieldNotesAzw3Url, 'field-notes.azw3'), await gardenDiary())

      await expect.element(summary).toHaveTextContent('2 of 2 imported')
      expect(bodySentTo('/account/books/new')).toMatchObject({ title: 'Field Notes', chapterCount: 4 })
      expect(sentPaths()).toContain('/account/books/book-1/cover?source=mobi')
      expect(sentPaths()).not.toContain('/account/books/book-1/koreader')
    }, 30_000)

    it('lists the files past the room left in the library as not imported, naming the limit', async () => {
      answer = numberedBooks()
      renderImporter({ bookCount: DEFAULT_LIMITS.books - 1 })
      await userEvent.upload(picker, [await named('one.epub'), await named('two.epub')])

      await expect.element(summary).toHaveTextContent('1 of 2 imported')
      await expect
        .element(row('two.epub').getByTestId('import-queue-status'))
        .toHaveTextContent(bookQuotaText(DEFAULT_LIMITS.books))
    }, 30_000)

    it('still opens the review for one file', async () => {
      renderImporter()
      await userEvent.upload(picker, [await named('one.epub')])

      await expect.element(review).toBeVisible()
      await expect.element(queue).not.toBeInTheDocument()
    })
  })

  describe('by keyboard', () => {
    it('reaches the picker with Tab, and opens it with Enter or Space', async () => {
      renderImporter()
      const opened = vi.fn()
      picker.element().addEventListener('click', opened)

      await userEvent.tab()
      await expect.element(picker).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await userEvent.keyboard(' ')

      expect(opened).toHaveBeenCalledTimes(2)
    })

    it('keeps focus on the picker after a refusal it gives at once, and describes the picker by it', async () => {
      renderImporter({ bookCount: DEFAULT_LIMITS.books })
      await userEvent.tab()
      await expect.element(picker).toHaveFocus()

      drop(await gardenDiary())

      await expect.element(alert).toBeVisible()
      await expect.element(picker).toHaveFocus()
      await expect
        .element(picker)
        .toHaveAccessibleDescription(expect.stringContaining(bookQuotaText(DEFAULT_LIMITS.books)))
    })

    it('cancels reading a PDF from the keyboard, and ignores the file once it is read', async () => {
      renderImporter()
      const file = await pdfPaper()
      const reading = slowFile(file)
      drop(file)

      await expect.element(page.getByRole('progressbar', { name: 'Reading the PDF' })).toBeVisible()
      const cancel = page.getByRole('button', { name: 'Cancel' })
      await userEvent.tab()
      await expect.element(cancel).toHaveFocus()
      await userEvent.keyboard('{Enter}')

      await expect.element(picker).toBeVisible()
      await reading.finish()
      await choose(await gardenDiary())
      await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Garden Diary')
    }, 30_000)

    it('saves with Enter from a details field', async () => {
      const onImported = renderImporter()
      await choose(await gardenDiary())

      await page.getByRole('textbox', { name: 'Author' }).click()
      await userEvent.keyboard('{Enter}')

      await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined))
    })

    it('works the chapter list and the preview from the keyboard', async () => {
      renderImporter()
      await choose(await gardenDiary())
      await chapterTitle(1).click()

      await userEvent.tab()
      const preview = page.getByRole('button', { name: 'Preview chapter 1' })
      await expect.element(preview).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect.element(preview).toHaveAttribute('aria-pressed', 'true')
      await expect.element(page.getByRole('region', { name: /^Preview: chapter 1, page 1 of/ })).toBeVisible()

      /** The Merge button of chapter 1 is disabled, so Tab skips it. */
      await userEvent.tab()
      await expect.element(page.getByRole('button', { name: 'Drop chapter 1' })).toHaveFocus()
      await userEvent.tab()
      await expect.element(chapterTitle(2)).toHaveFocus()
      await userEvent.tab()
      await userEvent.tab()
      await expect.element(page.getByRole('button', { name: 'Merge chapter 2 into the one before' })).toHaveFocus()
      await userEvent.keyboard(' ')
      expect(chapterCount()).toBe(2)

      saveButton.element().focus()
      await userEvent.tab({ shift: true })
      const close = page.getByRole('button', { name: 'Close preview' })
      await expect.element(close).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect.element(page.getByRole('region', { name: /^Preview:/ })).not.toBeInTheDocument()
    })

    it('pages through a long chapter’s preview with the keyboard', async () => {
      renderImporter()
      await choose(await gardenDiary())
      await page.getByRole('button', { name: 'Merge chapter 3 into the one before' }).click()
      await page.getByRole('button', { name: 'Merge chapter 2 into the one before' }).click()
      await page.getByRole('button', { name: 'Preview chapter 1' }).click()
      const previewRegion = page.getByRole('region', { name: /^Preview: chapter 1, page 1 of [2-9]$/ })
      await expect.element(previewRegion).toBeVisible()

      saveButton.element().focus()
      await userEvent.tab({ shift: true })
      await userEvent.tab({ shift: true })
      await expect.element(page.getByRole('button', { name: 'Next page' })).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect.element(page.getByRole('region', { name: /^Preview: chapter 1, page 2 of \d+$/ })).toBeVisible()
      await userEvent.tab({ shift: true })
      await expect.element(page.getByRole('button', { name: 'Previous page' })).toHaveFocus()
      await userEvent.keyboard(' ')
      await expect.element(page.getByRole('region', { name: /^Preview: chapter 1, page 1 of \d+$/ })).toBeVisible()
    })

    it('opens the list of left-out pictures with the keyboard', async () => {
      renderImporter()
      await choose(await figures())
      await expect.element(page.getByText('3 pictures · 2 left out')).toBeVisible()
      const why = page.getByText('Why?')

      why.element().focus()
      await expect.element(why).toHaveFocus()
      await userEvent.keyboard('{Enter}')

      expect(why.element().closest('details')?.open).toBe(true)
    })

    it('closes the read-again warning with Escape and keeps the reader’s chapter edits', async () => {
      renderImporter()
      await choose(await pdfPaper())
      const howRead = page.getByRole('region', { name: 'How the PDF was read' })
      await expect.element(howRead).toBeVisible()
      await page.getByRole('button', { name: 'Drop chapter 5' }).click()
      expect(chapterCount()).toBe(4)

      await howRead.getByRole('combobox', { name: 'Read Geist-Bold, 18pt as' }).selectOptions('Leave out')
      const warning = page.getByRole('dialog', { name: 'Reading the PDF again undoes your chapter changes.' })
      await expect.element(warning).toBeVisible()
      await userEvent.keyboard('{Escape}')

      await expect.element(warning).not.toBeInTheDocument()
      expect(chapterCount()).toBe(4)

      await howRead.getByRole('combobox', { name: 'Read Geist-Bold, 18pt as' }).selectOptions('Leave out')
      await expect.element(warning).toBeVisible()
      await warning.getByRole('button', { name: 'Read again' }).click()
      await expect.element(howRead.getByRole('combobox', { name: 'Read Geist-Bold, 18pt as' })).toHaveValue('drop')
      await expect.element(howRead).not.toHaveAttribute('aria-busy')
    }, 30_000)

    it('leaves the review in place when Escape is pressed in it', async () => {
      renderImporter()
      await choose(await gardenDiary())
      await page.getByRole('textbox', { name: 'Title' }).click()

      await userEvent.keyboard('{Escape}')

      await expect.element(review).toBeVisible()
      await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Garden Diary')
    })
  })
})

describe('BookImporter: a narrated EPUB', () => {
  const AUDIO_ID = 'audio-1'
  const readAlong = () => fixture(readAlongUrl, 'read-along.epub', 'application/epub+zip')
  const note = page.getByTestId('import-overlay')
  const keep = page.getByRole('checkbox', { name: 'Import the narration too' })

  /** The server taking the ebook, then the audiobook made of its narration, its chunks, its clips and the match. */
  const acceptNarration: Answer = async (path, init) => {
    if (path === '/account/books/new-audiobook') return json(201, { id: AUDIO_ID })
    const chunk = /^\/account\/books\/audio-1\/audio\/\d+\?offset=(\d+)$/.exec(path)
    if (chunk) return json(200, { received: Number(chunk[1]) + ((init?.body as Blob | undefined)?.size ?? 0) })
    if (path === `/account/books/${AUDIO_ID}/overlay`) {
      const body = JSON.parse(String(init?.body)) as { intent: string; from: number; clips: unknown[] }
      return body.intent === 'clips'
        ? json(200, { stored: body.from + body.clips.length })
        : json(200, { matched: 10, total: 10 })
    }
    return acceptEverything(path, init)
  }

  it('says the book is narrated and for how long, with a box to import the narration, ticked', async () => {
    renderImporter({ audiobooks: true })
    await choose(await readAlong())
    await expect
      .element(note)
      .toHaveTextContent(
        'Narrated: 1 min. The audio is imported as an audiobook paired with this book, and the sentence being read is marked as it plays.',
      )
    await expect.element(keep).toBeChecked()
    await expect.element(page.getByRole('region', { name: 'Narration' })).toBeVisible()
    await expectNoAxeViolations(review.element())
  })

  it('saves the ebook, then the audiobook, its audio, its clips and the match, and goes to the ebook', async () => {
    answer = acceptNarration
    const onImported = renderImporter({ audiobooks: true })
    await choose(await readAlong())
    await expect.element(keep).toBeChecked()
    await saveButton.click()

    await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined), {
      timeout: 15_000,
    })
    const paths = sentPaths()
    const at = (path: string) => paths.indexOf(path)
    expect(at(`/account/books/${BOOK_ID}/finish`)).toBeLessThan(at('/account/books/new-audiobook'))
    expect(
      paths.filter((p) => p.startsWith(`/account/books/${AUDIO_ID}/audio/`) && p.includes('offset')).sort(),
    ).toEqual([`/account/books/${AUDIO_ID}/audio/1?offset=0`, `/account/books/${AUDIO_ID}/audio/2?offset=0`])
    expect(at(`/account/books/${AUDIO_ID}/audio/finish`)).toBeLessThan(at(`/account/books/${AUDIO_ID}/overlay`))

    expect(bodySentTo('/account/books/new-audiobook')).toMatchObject({
      title: 'The Narrated Harbour',
      author: 'Ada Tester',
      narrator: 'Rex Reader',
      files: [
        { type: 'mp3', bytes: 27_020 },
        { type: 'mp3', bytes: 27_019 },
      ],
    })
    const overlays = sent()
      .filter((request) => request.path === `/account/books/${AUDIO_ID}/overlay`)
      .map((request) => JSON.parse(String(request.init?.body)))
    expect(overlays).toHaveLength(2)
    expect(overlays[0]).toMatchObject({ intent: 'clips', from: 0 })
    expect(overlays[0].clips).toHaveLength(10)
    expect(overlays[0].clips[0]).toMatchObject({
      file: 1,
      beginMs: 0,
      endMs: 2000,
      text: expect.stringMatching(/^River /),
    })
    expect(overlays[0].clips[9]).toMatchObject({ file: 2, beginMs: 8000, endMs: 9900 })
    expect(overlays[1]).toEqual({ intent: 'match', ebook: BOOK_ID })
  }, 30_000)

  it('asks before closing during the lookup, as the narration is still to be saved', async () => {
    const lookup = Promise.withResolvers<Response>()
    answer = (path, init) => (path.endsWith('/fill-details') ? lookup.promise : acceptNarration(path, init))
    const onImported = renderImporter({ audiobooks: true })
    await choose(await readAlong())
    await expect.element(keep).toBeChecked()
    await page.getByRole('textbox', { name: 'ISBN' }).fill('9780141439518')
    await saveButton.click()
    await expect.element(page.getByText('Looking up the cover and details…')).toBeVisible()
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false)
    lookup.resolve(json(200, { changed: { cover: true, description: true, year: true } }))
    const filled = ['cover', 'description', 'year']
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), filled), {
      timeout: 15_000,
    })
  }, 30_000)

  it('stops, without going to the ebook, when the page is left during the narration’s upload', async () => {
    const chunk = Promise.withResolvers<Response>()
    answer = (path, init) => (/\/audio\/\d+\?offset=/.test(path) ? chunk.promise : acceptNarration(path, init))
    const onImported = vi.fn<(id: string, coverRefusal?: CoverRefusal) => Promise<void>>(async () => {})
    const mounted = mount(
      <BookImporter imageBytesUsed={0} limits={DEFAULT_LIMITS} onImported={onImported} audiobooks />,
    )
    await choose(await readAlong())
    await saveButton.click()
    await expect
      .element(page.getByTestId('import-narration-status'), { timeout: 15_000 })
      .toMatchTextContent(/^Uploading the narration/)
    mounted.unmount()
    chunk.resolve(json(200, { received: 27_020 }))
    await vi.waitFor(() => expect(sentPaths()).toContain('/account/books'))
    expect(onImported).not.toHaveBeenCalled()
  }, 30_000)

  it('imports only the text when the box is unticked', async () => {
    answer = acceptNarration
    const onImported = renderImporter({ audiobooks: true })
    await choose(await readAlong())
    await keep.click()
    await expect.element(keep).not.toBeChecked()
    await saveButton.click()

    await vi.waitFor(() => expect(onImported).toHaveBeenCalledWith(BOOK_ID, undefined, expect.any(File), undefined))
    expect(sentPaths().filter((p) => !p.startsWith(`/account/books/${BOOK_ID}`) && p !== '/account/books/new')).toEqual(
      [],
    )
  })

  it('hides the box and says the narration is left out when audiobooks are off', async () => {
    renderImporter({ audiobooks: false })
    await choose(await readAlong())
    await expect
      .element(note)
      .toHaveTextContent(
        'Narrated: 1 min. Audiobooks aren’t turned on for this server, so the narration will be left out.',
      )
    await expect.element(page.getByTestId('import-overlay-keep')).not.toBeInTheDocument()
  })

  it('counts the book as two, and leaves the narration out when the library has room for one', async () => {
    renderImporter({ audiobooks: true, bookCount: DEFAULT_LIMITS.books - 1 })
    await choose(await readAlong())
    await expect
      .element(note)
      .toHaveTextContent(`Narrated: 1 min. The narration will be left out: ${bookQuotaText(DEFAULT_LIMITS.books)}`)
    await expect.element(page.getByTestId('import-overlay-keep')).not.toBeInTheDocument()
  })

  it('keeps the ebook, says why when the narration fails, discards its audiobook and links to the book', async () => {
    answer = (path, init) =>
      path === `/account/books/${AUDIO_ID}/overlay` && String(init?.body).includes('"match"')
        ? json(404, { error: 'not_found' })
        : acceptNarration(path, init)
    const onImported = renderImporter({ audiobooks: true })
    await choose(await readAlong())
    await saveButton.click()

    await expect
      .element(page.getByTestId('import-narration-failed'), { timeout: 15_000 })
      .toHaveTextContent(
        'The book was imported, but its narration wasn’t. Folio couldn’t pair it with the book. Import the file again to try once more.',
      )
    await expect
      .element(page.getByRole('link', { name: 'Open the book' }))
      .toHaveAttribute('href', `/account/books/${BOOK_ID}?status=imported`)
    expect(onImported).not.toHaveBeenCalled()
    const discard = sent().find(
      (request) => request.path === '/account/books' && String(request.init?.body).includes('delete'),
    )
    expect(String(discard?.init?.body)).toBe(`intent=delete&id=${AUDIO_ID}`)
  }, 30_000)
})
