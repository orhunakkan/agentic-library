import { describe, expect, it } from 'vitest'
import type { DraftChapter } from '~/shared/import/blocks'
import { nameMd5, partialMd5 } from '~/shared/koreader/digest'
import { fileSource, KOREADER_LINK_MAX_BYTES, linkBody } from '~/shared/koreader/source'

const bytes = Uint8Array.from({ length: 5000 }, (_, i) => i % 199)

const chapter = (title: string, anchors?: string[]): DraftChapter => ({
  title,
  blocks: [{ type: 'paragraph', runs: [{ text: 'text' }] }],
  ...(anchors ? { anchors } : {}),
})

describe('fileSource', () => {
  it('fingerprints an EPUB and a PDF by both of KOReader’s document matching methods', () => {
    expect(fileSource('Book.epub', bytes)).toEqual({
      partialMd5: partialMd5(bytes),
      nameMd5: nameMd5('Book.epub'),
      format: 'epub',
    })
    expect(fileSource('Paper.PDF', bytes)).toMatchObject({ format: 'pdf', nameMd5: nameMd5('Paper.PDF') })
  })

  it('leaves out every other format', () => {
    for (const name of ['notes.md', 'notes.zip', 'story.txt', 'page.html', 'letter.docx', 'tale.fb2'])
      expect(fileSource(name, bytes)).toBeNull()
  })
})

describe('linkBody', () => {
  const digests = { partialMd5: 'a'.repeat(32), nameMd5: 'b'.repeat(32) }

  it('sends an EPUB’s spine map with the trimmed titles it was made against', () => {
    const chapters = [chapter(' One ', ['x.xhtml']), chapter('Two', ['y.xhtml', 'z.xhtml'])]
    expect(linkBody({ ...digests, format: 'epub', spine: ['x.xhtml', 'gone.xhtml', 'y.xhtml'] }, chapters)).toEqual({
      ...digests,
      format: 'epub',
      fragments: [0, null, 1],
      chapters: ['One', 'Two'],
    })
  })

  it('sends a PDF’s page count, and an EPUB with no spine bare', () => {
    expect(linkBody({ ...digests, format: 'pdf', pdfPages: 312 }, [chapter('One')])).toEqual({
      ...digests,
      format: 'pdf',
      pdfPages: 312,
    })
    expect(linkBody({ ...digests, format: 'epub' }, [chapter('One')])).toEqual({ ...digests, format: 'epub' })
  })

  it('drops the map rather than send a link the server would refuse', () => {
    const spine = Array.from({ length: 5001 }, (_, i) => `f${i}.xhtml`)
    expect(linkBody({ ...digests, format: 'epub', spine }, [chapter('One', ['f0.xhtml'])])).toEqual({
      ...digests,
      format: 'epub',
    })
    const long = Array.from({ length: 1000 }, (_, i) => chapter(`${'Long title '.repeat(27)}${i}`, [`f${i}.xhtml`]))
    const body = linkBody({ ...digests, format: 'epub', spine: long.map((_, i) => `f${i}.xhtml`) }, long)
    expect(body).toEqual({ ...digests, format: 'epub' })
    expect(JSON.stringify(body).length).toBeLessThan(KOREADER_LINK_MAX_BYTES)
  })
})
