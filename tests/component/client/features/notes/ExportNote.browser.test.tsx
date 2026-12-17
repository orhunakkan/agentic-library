import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ExportNote } from '~/client/features/notes/ExportNote'
import type { Stroke } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { inkShade, type PageColor, pageShades } from '~/shared/notes/palette'
import type { PageTemplate } from '~/shared/notes/templates'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { catchDownloads, firstBytes } from '../../../../support/client/downloads'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/**
 * How long a file may take to make. A PNG fills and encodes 6.2 million pixels: about 100 ms alone, but well over
 * `expect.poll`'s default second when the whole component suite shares the machine.
 */
const MAKE_FILE_MS = 10_000

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const pen: Stroke = { tool: 'pen', color: 'ink', width: 'bold', points: [300, 300, 50, 900, 300, 50] }
const marker: Stroke = { tool: 'highlighter', color: 'yellow', width: 'fine', points: [300, 600, 50, 900, 600, 50] }

const exportButton = page.getByRole('button', { name: 'Export note' })
const dialog = page.getByRole('dialog', { name: 'Export note' })
const pageSelect = page.getByTestId('note-export-page')
const download = page.getByTestId('note-export-download')
/** The colour of one pixel of a PNG, as `#rrggbb`. */
async function pixelOf(png: Blob, x: number, y: number): Promise<string> {
  const bitmap = await createImageBitmap(png)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const context = canvas.getContext('2d')
  context?.drawImage(bitmap, 0, 0)
  const [red = 0, green = 0, blue = 0] = context?.getImageData(x, y, 1, 1).data ?? []
  return `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

/** Text as the PDF's title holds it: UTF-16BE hex after a byte-order mark. */
const pdfText = (value: string): string =>
  `<FEFF${[...value].map((_, i) => value.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()).join('')}>`

const format = (value: string) => page.getByRole('radio', { name: new RegExp(`^${value}`) })

/** Opens the dialog for a note of the given pages, with downloads caught and requests watched. */
async function openDialog(
  pages: Stroke[][],
  {
    name = 'Lecture 4',
    pageColor = 'light' as PageColor,
    template = 'grid' as PageTemplate,
    texts = [] as (string | null)[],
  } = {},
) {
  const downloads = catchDownloads()
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  mount(
    <ExportNote
      pages={pages.map((strokes) => ({ strokes, template }))}
      texts={pages.map((_, i) => texts[i] ?? null)}
      pageColor={pageColor}
      name={name}
    />,
  )
  await exportButton.click()
  await expect.element(dialog).toBeVisible()
  return { downloads, fetchSpy }
}

describe('ExportNote', () => {
  it('opens a dialog naming what an export holds, with nothing in it failing an accessibility check', async () => {
    await openDialog([[pen]])
    await expect
      .element(
        dialog.getByText(
          'Exports the page as you see it, with its template, on your page colour. It’s made on this device; nothing is sent to Folio.',
        ),
      )
      .toBeVisible()
    await expectNoAxeViolations(dialog.element())
  })

  it('asks no page for a note of one page, and Cancel closes the dialog', async () => {
    await openDialog([[pen]])
    expect(pageSelect.query()).toBeNull()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('offers each page of a longer note for PNG and SVG, starting at Page 1', async () => {
    await openDialog([[pen], [], [marker]])
    await format('PNG').click()
    await expect.element(pageSelect).toHaveValue('0')
    expect([...(pageSelect.element() as HTMLSelectElement).options].map((option) => option.text)).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
    ])
  })

  it('downloads the page chosen as a PNG of 2,100 by 2,970 pixels, named for the note and the page, sending nothing', async () => {
    const { downloads, fetchSpy } = await openDialog([[pen], [marker]])
    await format('PNG').click()
    await pageSelect.selectOptions('1')
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    const [file] = downloads
    const png = file?.blob ?? new Blob()
    expect(file?.name).toBe('Lecture 4 - page 2.png')
    expect(png.type).toBe('image/png')
    expect(await firstBytes(png, 8)).toEqual(PNG_SIGNATURE)
    const bitmap = await createImageBitmap(png)
    expect([bitmap.width, bitmap.height]).toEqual([PAGE_WIDTH, PAGE_HEIGHT])
    /** Page 2's highlighter is there and page 1's pen isn't, at points clear of the grid lines every 50. */
    expect(await pixelOf(png, 610, 610)).not.toBe(pageShades('light').paper)
    expect(await pixelOf(png, 610, 305)).toBe(pageShades('light').paper)
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('rules the PNG with the page’s template', async () => {
    const { downloads } = await openDialog([[]], { template: 'lined' })
    await format('PNG').click()
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    const png = downloads[0]?.blob ?? new Blob()
    const { paper, grid } = pageShades('light')
    expect([await pixelOf(png, 625, 250), await pixelOf(png, 650, 225)]).toEqual([grid, paper])
  })

  it('draws the PNG on the page colour in use, a pixel per page unit', async () => {
    const { downloads } = await openDialog([[pen]], { pageColor: 'dark' })
    await format('PNG').click()
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    const png = downloads[0]?.blob ?? new Blob()
    /** On the pen line from (300, 300) to (900, 300), and a spot of paper, each clear of the grid lines every 50. */
    expect(await pixelOf(png, 610, 305)).toBe(inkShade(pen, 'dark'))
    expect(await pixelOf(png, 1225, 1225)).toBe(pageShades('dark').paper)
  })

  it('downloads the page as an SVG with one path for each stroke and one for the grid', async () => {
    const { downloads } = await openDialog([[pen, marker, pen]])
    await format('SVG').click()
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    const [file] = downloads
    expect(file?.name).toBe('Lecture 4 - page 1.svg')
    expect(file?.blob.type).toBe('image/svg+xml')
    const svg = await (file?.blob ?? new Blob()).text()
    expect(svg.match(/<path/g)).toHaveLength(4)
  })

  it('draws the SVG of the page chosen on the page colour in use', async () => {
    const { downloads } = await openDialog([[pen], [marker]], { pageColor: 'dark' })
    await format('SVG').click()
    await pageSelect.selectOptions('1')
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    const svg = await (downloads[0]?.blob ?? new Blob()).text()
    expect(svg).toContain(`<rect width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}" fill="${pageShades('dark').paper}"/>`)
    const ink = svg.match(/<path [^>]*>/g)?.filter((path) => !path.includes('fill="none"')) ?? []
    expect(ink).toHaveLength(1)
    expect(ink[0]).toContain(`fill="${inkShade(marker, 'dark')}"`)
    expect(ink[0]).toContain('fill-opacity=')
  })

  it('starts again at Page 1 each time it opens', async () => {
    await openDialog([[pen], [marker]])
    await format('SVG').click()
    await pageSelect.selectOptions('1')
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await exportButton.click()
    await expect.element(pageSelect).toHaveValue('0')
  })

  it('offers PDF first and chooses it, with what each format holds', async () => {
    await openDialog([[pen], [marker]])
    const radios = page.getByTestId('note-export-format')
    expect(radios.elements().map((radio) => (radio as HTMLInputElement).value)).toEqual(['pdf', 'png', 'svg'])
    await expect.element(format('PDF')).toBeChecked()
    await expect.element(format('PDF')).toHaveAccessibleName(/Every page, for printing or sharing/)
    await expect.element(format('PNG')).toHaveAccessibleName(/One page, as an image/)
    await expect.element(format('SVG')).toHaveAccessibleName(/One page, as a vector drawing/)
  })

  it('hides the page select for PDF, which holds every page, and shows it again for PNG', async () => {
    await openDialog([[pen], [marker]])
    expect(pageSelect.query()).toBeNull()
    await format('PNG').click()
    await expect.element(pageSelect).toBeVisible()
    await format('PDF').click()
    await expect.element(pageSelect).not.toBeInTheDocument()
  })

  it('downloads every page as a PDF named for the note, sending nothing', async () => {
    const { downloads, fetchSpy } = await openDialog([[pen], [marker], []])
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    const [file] = downloads
    const pdf = file?.blob ?? new Blob()
    expect(file?.name).toBe('Lecture 4.pdf')
    expect(pdf.type).toBe('application/pdf')
    const text = await pdf.text()
    expect(text).toContain(`/Title ${pdfText('Lecture 4')}`)
    expect(new TextDecoder().decode(new Uint8Array(await firstBytes(pdf, 5)))).toBe('%PDF-')
    expect(text.match(/\/Type \/Page\b/g)).toHaveLength(3)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('puts the pages’ text in the PDF, saying how many of the pages with ink have some', async () => {
    const { downloads } = await openDialog([[pen], [marker], [], [pen]], { texts: ['Supply', null, null, 'Demand'] })
    const withText = page.getByTestId('note-export-text')
    await expect.element(withText).toBeChecked()
    await expect.element(withText).toHaveAccessibleName('Include the text of 2 of 3 pages, so the PDF can be searched')
    await expect
      .element(withText)
      .toHaveAccessibleDescription('A word found is marked near where it’s written, not exactly on it.')
    await expectNoAxeViolations(dialog.element())
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    expect(await downloads[0]?.blob.text()).toContain('/Subtype /Type3')

    await exportButton.click()
    ;(withText.element() as HTMLElement).focus()
    await userEvent.keyboard(' ')
    await expect.element(withText).not.toBeChecked()
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(2)
    expect(await downloads[1]?.blob.text()).not.toContain('/Font')
  })

  it('offers the text for a PDF alone', async () => {
    await openDialog([[pen], []], { texts: ['Supply', null] })
    const withText = page.getByTestId('note-export-text')
    await expect.element(withText).toHaveAccessibleName('Include the page’s text, so the PDF can be searched')
    await format('SVG').click()
    await expect.element(withText).not.toBeInTheDocument()
  })

  it('says to read the handwriting first when no page has a text', async () => {
    await openDialog([[pen], [pen]], { texts: [null, '[?]\n[?]'] })
    const hint = page.getByTestId('note-export-no-text')
    await expect.element(hint).toHaveTextContent('Read the handwriting first to make the PDF searchable.')
    expect(page.getByTestId('note-export-text').query()).toBeNull()
    await format('PNG').click()
    await expect.element(hint).not.toBeInTheDocument()
  })

  it('says nothing of text for a note with no ink', async () => {
    await openDialog([[]], { texts: ['Erased since'] })
    expect(page.getByTestId('note-export-text').query()).toBeNull()
    expect(page.getByTestId('note-export-no-text').query()).toBeNull()
  })

  it('downloads nothing when the dialog is closed while the file is being made', async () => {
    const realToBlob = HTMLCanvasElement.prototype.toBlob
    let finish: (() => Promise<void>) | undefined
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      callback,
      ...rest
    ) {
      finish = () =>
        new Promise((resolve) => {
          realToBlob.call(
            this,
            (blob) => {
              callback(blob)
              resolve()
            },
            ...rest,
          )
        })
    })
    const { downloads } = await openDialog([[pen]])
    await format('PNG').click()
    await download.click()
    await expect.poll(() => finish).toBeDefined()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    await finish?.()
    /** A task later, after what the PNG's promise runs once it settles. */
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(downloads).toEqual([])
    await exportButton.click()
    await expect.element(download).toBeEnabled()
  })

  it('says so when the file can’t be made, and stays open to try again', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(null))
    const { downloads } = await openDialog([[pen]])
    await format('PNG').click()
    await download.click()
    await expect
      .element(page.getByTestId('note-export-error'))
      .toHaveTextContent('The file couldn’t be made. Try again, or export one page as SVG.')
    await expect.element(dialog).toBeVisible()
    await expect.element(download).toBeEnabled()
    expect(downloads).toEqual([])
  })
})

describe('ExportNote’s text', () => {
  /** Opens the dialog in `locale` for a note of `count` pages, named in the reader's own accented words. */
  async function openText(locale: TestLocale, count: number, text: string | null = null) {
    mount(
      <ExportNote
        pages={Array.from({ length: count }, () => ({ strokes: [pen], template: 'grid' }))}
        texts={Array.from({ length: count }, () => text)}
        pageColor="light"
        name="Ŀéçţûŕé"
      />,
      {
        locale,
      },
    )
    await page.getByTestId('note-export').click()
    await expect.element(page.getByRole('dialog')).toBeVisible()
  }

  const EXPORT_STATES: [string, (locale: TestLocale) => Promise<void>][] = [
    ['for a PDF', (locale) => openText(locale, 1)],
    ['for a PDF with its page’s text', (locale) => openText(locale, 1, 'Ŝûƥƥłý')],
    ['for a PDF with the texts of its pages', (locale) => openText(locale, 3, 'Ŝûƥƥłý')],
    [
      'for one page of several as a PNG',
      async (locale) => {
        await openText(locale, 3)
        await page.getByTestId('note-export-format').nth(1).click()
        await expect.element(pageSelect).toBeVisible()
      },
    ],
    [
      'after a file that couldn’t be made',
      async (locale) => {
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(null))
        await openText(locale, 1)
        await page.getByTestId('note-export-format').nth(1).click()
        await download.click()
        await expect.element(page.getByTestId('note-export-error')).toBeVisible()
      },
    ],
  ]

  it.each(EXPORT_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    await show('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(EXPORT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    /** The formats are named by their file types, which every language calls so. */
    expect(untranslatedWords(visibleText(document.body), ['Folio', 'PDF', 'PNG', 'SVG'])).toEqual([])
  })
})
