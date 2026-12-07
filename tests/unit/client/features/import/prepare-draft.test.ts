import { describe, expect, it } from 'vitest'
import type { DrawnCover } from '~/client/features/book-details/cover-image'
import type { DrawnPicture } from '~/client/features/import/picture-draw'
import { drawPictures, prepareDraft } from '~/client/features/import/prepare-draft'
import type { DraftBook, DraftChapter, SourcePicture } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'

const para = (text: string) => ({ type: 'paragraph' as const, runs: [{ text }] })
const picture = (image: number) => ({ type: 'image' as const, image, alt: '' })
const source = (key: string, size: number): SourcePicture => ({
  key,
  bytes: new Uint8Array(size),
  type: 'image/png',
})

const draftOf = (more: Partial<DraftBook> = {}): DraftBook => ({
  title: 'A book',
  author: 'Ada',
  language: 'en',
  details: { ...NO_DETAILS, isbn: '9780141439518' },
  cover: null,
  chapters: [{ title: 'One', blocks: [para('a')] }],
  pictures: [],
  ...more,
})

/** Draws each picture as a blob of its source's size, so the plan's room can be set in bytes. */
const drawBySize = async (bytes: Uint8Array): Promise<DrawnPicture> => ({
  blob: new Blob([new Uint8Array(bytes.length)], { type: 'image/png' }),
  width: 200,
  height: 100,
})

const noCover = async (): Promise<DrawnCover> => ({ problem: 'unreadable' })

describe('prepareDraft', () => {
  it('saves a book as it was read, with its details', async () => {
    const prepared = await prepareDraft(draftOf({ details: { ...NO_DETAILS, publisher: 'House' } }), {
      imageBytesLeft: 1000,
      draw: drawBySize,
      drawCover: noCover,
    })
    expect(prepared).toEqual({
      ok: true,
      picturesLeftOut: 0,
      draft: {
        book: {
          title: 'A book',
          author: 'Ada',
          language: 'en',
          ...NO_DETAILS,
          publisher: 'House',
          pageProgression: null,
          textDirection: null,
        },
        chapters: [{ title: 'One', blocks: [para('a')] }],
        pictures: [],
        cover: null,
      },
    })
  })

  it('carries the page progression and the direction the import found', async () => {
    const draft = draftOf({ pageProgression: 'rtl', textDirection: 'rtl' })
    const prepared = await prepareDraft(draft, { imageBytesLeft: 0, drawCover: noCover })
    expect(prepared.ok && prepared.draft.book).toMatchObject({ pageProgression: 'rtl', textDirection: 'rtl' })
  })

  it('names a blank author "Unknown author", as the reader would have had to', async () => {
    const prepared = await prepareDraft(draftOf({ author: '  ' }), { imageBytesLeft: 0, drawCover: noCover })
    expect(prepared.ok && prepared.draft.book.author).toBe('Unknown author')
  })

  it('drops an ISBN the review would refuse, and keeps a good one', async () => {
    const bad = await prepareDraft(draftOf({ details: { ...NO_DETAILS, isbn: '12345' } }), { imageBytesLeft: 0 })
    expect(bad.ok && bad.draft.book.isbn).toBeNull()
    const good = await prepareDraft(draftOf(), { imageBytesLeft: 0 })
    expect(good.ok && good.draft.book.isbn).toBe('9780141439518')
  })

  it('leaves out the pictures past the room left in the library, and counts them', async () => {
    const chapters: DraftChapter[] = [
      { title: 'One', blocks: [para('a'), picture(1)] },
      { title: 'Two', blocks: [picture(2), para('b'), { ...picture(3), caption: [{ text: 'A map' }] }] },
    ]
    const prepared = await prepareDraft(
      draftOf({ chapters, pictures: [source('a.png', 60), source('b.png', 60), source('c.png', 60)] }),
      { imageBytesLeft: 100, draw: drawBySize, drawCover: noCover },
    )
    if (!prepared.ok) throw new Error('not prepared')
    expect(prepared.picturesLeftOut).toBe(2)
    expect(prepared.draft.pictures.map((p) => p.size)).toEqual([60])
    expect(prepared.draft.chapters).toEqual([
      { title: 'One', blocks: [para('a'), picture(1)] },
      { title: 'Two', blocks: [para('b'), { ...picture(0), caption: [{ text: 'A map' }] }] },
    ])
  })

  it('counts a picture the file doesn’t hold, or that can’t be drawn, as left out', async () => {
    const chapters: DraftChapter[] = [{ title: 'One', blocks: [para('a'), picture(1), picture(2)] }]
    const prepared = await prepareDraft(
      draftOf({ chapters, pictures: [{ key: 'gone.png', problem: 'missing' }, source('b.png', 10)] }),
      { imageBytesLeft: 1000, draw: async () => ({ problem: 'unreadable' }) },
    )
    expect(prepared.ok && prepared.picturesLeftOut).toBe(2)
  })

  it('keeps the file’s own cover when it can be drawn, and leaves it out when it can’t', async () => {
    const cover = {
      bytes: new Uint8Array(4),
      info: { type: 'image/jpeg' as const, width: 600, height: 900 },
      from: 'epub' as const,
    }
    const drawn = new Blob(['cover'], { type: 'image/jpeg' })
    const kept = await prepareDraft(draftOf({ cover }), {
      imageBytesLeft: 0,
      drawCover: async () => ({ blob: drawn, width: 600, height: 900 }),
    })
    expect(kept.ok && kept.draft.cover).toEqual({ blob: drawn, from: 'epub' })
    const lost = await prepareDraft(draftOf({ cover }), { imageBytesLeft: 0, drawCover: noCover })
    expect(lost.ok && lost.draft.cover).toBeNull()
  })

  it('refuses a book with no chapter it can save, as the review does', async () => {
    const prepared = await prepareDraft(draftOf({ chapters: [{ title: 'Empty', blocks: [] }] }), {
      imageBytesLeft: 0,
    })
    expect(prepared).toEqual({ ok: false, problem: 'none' })
  })
})

describe('drawPictures', () => {
  it('draws each picture the chapters show once, and says why one couldn’t be', async () => {
    const chapters: DraftChapter[] = [{ title: 'One', blocks: [picture(1), picture(2), picture(1), picture(3)] }]
    const drawn: number[] = []
    const pictures = await drawPictures(
      { chapters, pictures: [source('a.png', 5), { key: 'b.png', problem: 'remote' }] },
      async (bytes) => {
        drawn.push(bytes.length)
        return drawBySize(bytes)
      },
    )
    expect(drawn).toEqual([5])
    expect(pictures.get(1)?.state).toEqual({ ok: true, bytes: 5, width: 200, height: 100 })
    expect(pictures.get(1)?.blob?.size).toBe(5)
    expect(pictures.get(2)).toEqual({ state: { ok: false, problem: 'remote' } })
    expect(pictures.get(3)).toEqual({ state: { ok: false, problem: 'missing' } })
  })

  it('stops drawing when it is told to', async () => {
    const chapters: DraftChapter[] = [{ title: 'One', blocks: [picture(1), picture(2)] }]
    const controller = new AbortController()
    let draws = 0
    const pictures = drawPictures(
      { chapters, pictures: [source('a.png', 5), source('b.png', 5)] },
      async (bytes) => {
        draws++
        controller.abort()
        return drawBySize(bytes)
      },
      controller.signal,
    )
    await expect(pictures).rejects.toThrow()
    expect(draws).toBe(1)
  })
})
