import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ExportNote } from '~/client/features/notes/ExportNote'
import type { Stroke } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { catchDownloads, firstBytes } from '../../../../support/client/downloads'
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
const format = (value: string) => page.getByRole('radio', { name: new RegExp(`^${value}`) })

/** Opens the dialog for a note of the given pages, with downloads caught and requests watched. */
async function openDialog(pages: Stroke[][], name = 'Lecture 4') {
  const downloads = catchDownloads()
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  mount(<ExportNote pages={pages.map((strokes) => ({ strokes }))} pageColor="light" name={name} />)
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
          'Exports the page as you see it, with its grid, on your page colour. It’s made on this device; nothing is sent to Folio.',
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

  it('downloads the page as a PNG of 2,100 by 2,970 pixels, named for the note and the page, sending nothing', async () => {
    const { downloads, fetchSpy } = await openDialog([[pen], [marker]])
    await format('PNG').click()
    await pageSelect.selectOptions('1')
    await download.click()
    await expect.poll(() => downloads.length, { timeout: MAKE_FILE_MS }).toBe(1)
    const [file] = downloads
    expect(file?.name).toBe('Lecture 4 - page 2.png')
    expect(file?.blob.type).toBe('image/png')
    expect(await firstBytes(file?.blob ?? new Blob(), 8)).toEqual(PNG_SIGNATURE)
    const bitmap = await createImageBitmap(file?.blob ?? new Blob())
    expect([bitmap.width, bitmap.height]).toEqual([PAGE_WIDTH, PAGE_HEIGHT])
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect.element(dialog).not.toBeInTheDocument()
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
    expect(file?.name).toBe('Lecture 4.pdf')
    expect(file?.blob.type).toBe('application/pdf')
    expect(new TextDecoder().decode(new Uint8Array(await firstBytes(file?.blob ?? new Blob(), 5)))).toBe('%PDF-')
    expect((await (file?.blob ?? new Blob()).text()).match(/\/Type \/Page\b/g)).toHaveLength(3)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
