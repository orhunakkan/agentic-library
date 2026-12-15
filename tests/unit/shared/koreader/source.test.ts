import { describe, expect, it, vi } from 'vitest'
import type { DraftChapter } from '~/shared/import/blocks'
import { nameMd5, partialMd5 } from '~/shared/koreader/digest'
import { fileSource, fileSourceOf, KOREADER_LINK_MAX_BYTES, linkBody } from '~/shared/koreader/source'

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
    for (const name of [
      'notes.md',
      'notes.zip',
      'story.txt',
      'page.html',
      'letter.docx',
      'tale.fb2',
      'novel.mobi',
      'novel.azw3',
    ])
      expect(fileSource(name, bytes)).toBeNull()
  })
})

describe('fileSourceOf', () => {
  it('fingerprints a file read by slices as fileSource does its bytes, without reading it whole', async () => {
    const big = new Uint8Array(5 * 1024 * 1024).map((_, i) => (i * 31) % 251)
    const file = new File([big], 'Narrated.epub')
    const read = vi.spyOn(file, 'slice')
    expect(await fileSourceOf(file)).toEqual(fileSource('Narrated.epub', big))
    expect(read.mock.calls.every(([start = 0, end = file.size]) => end - start <= 1024)).toBe(true)
    expect(await fileSourceOf(new File([bytes], 'notes.md'))).toBeNull()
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
