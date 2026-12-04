import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { loadMammoth, readDocx } from '~/shared/import/docx'
import { makeDocx, words } from '../../../fixtures/zip'

const png = new Uint8Array(readFileSync(new URL('../../../fixtures/images/wide.png', import.meta.url)))

describe('readDocx', () => {
  it('makes Word’s headings into chapters', async () => {
    const docx = makeDocx({
      paragraphs: ['Spring', 'Summer', 'Autumn'].flatMap((heading) => [
        { heading },
        { heading: `About ${heading}`, level: 2 },
        { runs: [words(150)] },
      ]),
    })
    const book = await readDocx(docx, 'seasons.docx')
    expect(book.chapters.map((c) => c.title)).toEqual(['Spring', 'Summer', 'Autumn'])
    expect(book.chapters[0]?.blocks[0]).toEqual({ type: 'heading', level: 3, runs: [{ text: 'About Spring' }] })
  })

  it('keeps bold and italic text', async () => {
    const docx = makeDocx({
      paragraphs: [
        { runs: ['Plain, ', { text: 'bold', bold: true }, ' and ', { text: 'leaning', italic: true }, '.'] },
      ],
    })
    const book = await readDocx(docx, 'styles.docx')
    expect(book.chapters[0]?.blocks).toEqual([
      {
        type: 'paragraph',
        runs: [
          { text: 'Plain, ' },
          { text: 'bold', style: 'strong' },
          { text: ' and ' },
          { text: 'leaning', style: 'em' },
          { text: '.' },
        ],
      },
    ])
  })

  it('keeps a picture, numbered in the order it comes', async () => {
    const docx = makeDocx({ paragraphs: [{ runs: ['Before.'] }, { image: png, alt: 'A wide view' }] })
    const book = await readDocx(docx, 'pictures.docx')
    expect(book.pictures).toEqual([{ key: 'docx/1', bytes: png, type: 'image/png' }])
    expect(book.chapters[0]?.blocks[1]).toEqual({ type: 'image', image: 1, alt: 'A wide view' })
  })

  it('takes its details from docProps/core.xml', async () => {
    const docx = makeDocx({
      core: {
        title: ' Field  Notes ',
        author: 'Ada Tester',
        language: 'de-AT',
        description: 'Notes from <b>a</b> field.',
      },
      paragraphs: [{ runs: ['Text.'] }],
    })
    const book = await readDocx(docx, 'notes.docx')
    expect(book).toMatchObject({ title: 'Field Notes', author: 'Ada Tester', language: 'de-AT', cover: null })
    expect(book.details).toMatchObject({ description: 'Notes from a field.', isbn: null })
  })

  it('takes its title from the file name when it has no core.xml, or an empty title in it', async () => {
    const bare = await readDocx(makeDocx({ paragraphs: [{ runs: ['Text.'] }] }), 'my_report.docx')
    expect(bare).toMatchObject({ title: 'my report', author: '', language: 'en' })
    const empty = makeDocx({ core: { author: 'Someone' }, paragraphs: [{ runs: ['Text.'] }] })
    expect(await readDocx(empty, 'draft-two.docx')).toMatchObject({ title: 'draft two', author: 'Someone' })
  })

  it('refuses a document over the unzipped size limit before loading the converter', async () => {
    const mammoth = vi.fn(loadMammoth)
    const docx = makeDocx({ paragraphs: [{ runs: [words(500)] }] })
    await expect(readDocx(docx, 'big.docx', { mammoth, zip: { maxTotalBytes: 100 } })).rejects.toThrow(/too large/)
    expect(mammoth).not.toHaveBeenCalled()
  })
})
