import { readFileSync } from 'node:fs'
import type { MOBI, MobiBook, MobiDocument } from 'foliate-js/mobi.js'
import { describe, expect, it, vi } from 'vitest'
import { type FoliateMobiLoader, loadFoliateMobi, openMobi } from '~/client/features/import/mobi-open'

const image = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../../fixtures/images/${name}`, import.meta.url)))
const png = image('wide.png')

/** A section's document as DOMParser makes one, or one that isn't valid XHTML. */
const documentOf = (html: string, { broken = false } = {}): MobiDocument => ({
  body: broken ? null : { innerHTML: html },
  querySelector: (selector) => (broken && selector === 'parsererror' ? {} : null),
})

const section = (html: string) => ({ createDocument: async () => documentOf(html) })

interface Stub {
  isMOBI?: boolean
  headers?: MOBI['headers']
  book?: Partial<MobiBook>
  /** Thrown by `open`, once it has read the headers. */
  fails?: unknown
  /** The file's resources, by index from 0; any other fails to load. */
  resources?: Record<number, ArrayBuffer | Uint8Array>
}

/** Stands in for foliate-js, which needs a DOM: a book of the sections and metadata a test gives. */
function stub({ isMOBI = true, headers, book, fails, resources = {} }: Stub = {}) {
  const destroy = vi.fn()
  const loadResource = vi.fn(async (index: number) => {
    const found = resources[index]
    if (!found) throw new RangeError('Record index out of bounds')
    return found
  })
  const unzlibs: ((data: Uint8Array) => Promise<Uint8Array>)[] = []
  /** The books `open` answered. */
  const opened: MobiBook[] = []
  class FakeMobi {
    headers: MOBI['headers']
    loadResource = loadResource
    constructor({ unzlib }: { unzlib: (data: Uint8Array) => Promise<Uint8Array> }) {
      unzlibs.push(unzlib)
    }
    async open(): Promise<MobiBook> {
      this.headers = headers ?? { palmdoc: { encryption: 0 }, exth: {} }
      if (fails !== undefined) throw fails
      const made: MobiBook = {
        sections: [section('<p>Hello.</p>')],
        metadata: { title: 'Tides' },
        getCover: async () => undefined,
        resolveHref: (href) => ({ index: Number(href.split(':')[1]) }),
        loadResource: async () => {
          throw new Error('no blob URLs under Node')
        },
        loadText: async () => '',
        destroy,
        ...book,
      }
      opened.push(made)
      return made
    }
  }
  const load: FoliateMobiLoader = async () => ({ isMOBI: async () => isMOBI, MOBI: FakeMobi })
  return { load, destroy, loadResource, unzlibs, opened }
}

const file = (name = 'tides.azw3', content: BlobPart = 'bytes') => new File([content], name)
const open = (given?: Stub) => openMobi(file(), { load: stub(given).load })
const entry = (index: number, label?: string) => ({ label, href: `filepos:${index}` })

describe('openMobi: refusals', () => {
  it('refuses a file that isn’t a Kindle book', async () => {
    await expect(open({ isMOBI: false })).rejects.toMatchObject({
      problem: { code: 'unreadable', reason: 'This isn’t a Kindle book file' },
    })
  })

  it('refuses a book locked with DRM, whether foliate opens it or fails to', async () => {
    const headers = { palmdoc: { encryption: 2 }, exth: {} }
    await expect(open({ headers })).rejects.toMatchObject({ problem: { code: 'drm' } })
    await expect(open({ headers, fails: new Error('Unknown compression type') })).rejects.toMatchObject({
      problem: { code: 'drm' },
    })
  })

  it('refuses a file in the newer locked container, which isn’t a MOBI one at all', async () => {
    const locked = new Uint8Array([0xea, ...new TextEncoder().encode('DRMION'), 0xee, 1, 2, 3])
    const { load } = stub({ isMOBI: false })
    await expect(openMobi(file('novel.azw', locked), { load })).rejects.toMatchObject({ problem: { code: 'drm' } })
  })

  it('says why foliate couldn’t read a file', async () => {
    await expect(open({ fails: new Error('Missing MOBI header') })).rejects.toMatchObject({
      message: 'This file couldn’t be read: Missing MOBI header.',
      problem: { code: 'unreadable', reason: 'Missing MOBI header' },
    })
    await expect(open({ fails: 'odd' })).rejects.toMatchObject({ problem: { code: 'unreadable', reason: 'odd' } })
  })

  it('doesn’t blame the file when the reader itself can’t be downloaded', async () => {
    const offline = new TypeError('Failed to fetch dynamically imported module')
    await expect(openMobi(file(), { load: () => Promise.reject(offline) })).rejects.toBe(offline)
  })

  it('refuses a book with no text', async () => {
    await expect(open({ book: { sections: [section('')] } })).rejects.toMatchObject({ problem: { code: 'no-text' } })
  })
})

describe('openMobi: sections', () => {
  it('reads each section in order, and skips one with nothing to read', async () => {
    const { load, destroy } = stub({
      book: { sections: [section('<p>One.</p>'), {}, section('<p>Two.</p>')] },
    })
    const draft = await openMobi(file(), { load })
    expect(draft.chapters).toEqual([
      {
        title: 'Tides',
        blocks: [
          { type: 'paragraph', runs: [{ text: 'One.' }] },
          { type: 'paragraph', runs: [{ text: 'Two.' }] },
        ],
      },
    ])
    expect(destroy).toHaveBeenCalledOnce()
  })

  it('reads a KF8 section that isn’t valid XHTML as HTML, without loading what it shows', async () => {
    let asHtml = false
    const broken = {
      createDocument: async () => documentOf('<p>Read as HTML.</p>', { broken: !asHtml }),
      /** foliate loads what the section shows before it settles on HTML, so a picture that won't load would stop it. */
      load: async () => {
        await opened[0]?.loadResource('kindle:embed:0001')
        asHtml = true
        return 'blob:section'
      },
    }
    const { load, opened } = stub({ book: { sections: [broken] } })
    const draft = await openMobi(file(), { load })
    expect(draft.chapters[0]?.blocks).toEqual([{ type: 'paragraph', runs: [{ text: 'Read as HTML.' }] }])
  })

  it('reads an entry of the contents as the title of the section it lands on, the first entry winning', async () => {
    const draft = await open({
      book: {
        sections: [section('<p>Title page.</p>'), section('<p>First.</p>'), section('<p>Second.</p>')],
        toc: [entry(1, 'One'), entry(1, 'Also one'), entry(2, ' '), entry(2, 'Two'), entry(-1, 'Lost'), entry(1)],
      },
    })
    expect(draft.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
  })

  it('passes over an entry that leads nowhere', async () => {
    const draft = await open({
      book: {
        sections: [section('<p>First.</p>'), section('<p>Second.</p>')],
        toc: [entry(9, 'Nowhere'), entry(8, 'Broken'), entry(0, 'One'), entry(1, 'Two')],
        resolveHref: async (href) => {
          if (href === 'filepos:8') throw new TypeError('no match')
          return href === 'filepos:9' ? undefined : { index: Number(href.split(':')[1]) }
        },
      },
    })
    expect(draft.chapters.map((c) => c.title)).toEqual(['One', 'Two'])
  })

  it('leaves out the book’s own contents page, unless a chapter shares its section', async () => {
    const contentsPage = '<p>Contents</p><p><a filepos="1">One</a></p>'
    const book = {
      sections: [section('<p>First.</p>'), section('<p>Second.</p>'), section(contentsPage)],
      toc: [entry(0, 'One'), entry(1, 'Two')],
    }
    const apart = await open({ book: { ...book, landmarks: [{ href: 'x' }, { type: ['toc'], href: 'filepos:2' }] } })
    expect(apart.chapters.map((c) => [c.title, c.blocks.length])).toEqual([
      ['One', 1],
      ['Two', 1],
    ])
    const shared = await open({ book: { ...book, landmarks: [{ type: ['toc'], href: 'filepos:1' }] } })
    expect(shared.chapters.map((c) => [c.title, c.blocks.length])).toEqual([
      ['One', 1],
      ['Two', 3],
    ])
  })

  it('keeps a section that holds more of the text than of the contents', async () => {
    const shared = '<p>The last page of chapter two, before the contents.</p><p><a filepos="1">One</a></p>'
    const draft = await open({
      book: {
        sections: [section('<p>First.</p>'), section('<p>Second.</p>'), section(shared)],
        toc: [entry(0, 'One'), entry(1, 'Two')],
        landmarks: [{ type: ['toc'], href: 'filepos:2' }],
      },
    })
    expect(draft.chapters[1]?.blocks).toHaveLength(3)
  })

  it('keeps a contents page when the contents name too few sections to tell it from the text', async () => {
    const draft = await open({
      book: {
        sections: [section('<p>The whole book.</p>'), section('<p>More.</p>')],
        toc: [entry(1, 'More')],
        landmarks: [{ type: ['toc'], href: 'filepos:0' }],
      },
    })
    expect(draft.chapters[0]?.blocks).toHaveLength(2)
  })
})

describe('openMobi: pictures', () => {
  it('names each picture by its number, loads it once, and lists one that won’t load as missing', async () => {
    const html = [
      '<p>Pictures.</p>',
      '<img recindex="00001" alt="MOBI 6">',
      '<img src="kindle:embed:000C?mime=image/png" alt="KF8">',
      '<svg><image xlink:href="kindle:embed:0001?mime=image/png" width="5"/></svg>',
      '<img recindex="00007" alt="Lost">',
      '<img recindex="none">',
      '<img src="kindle:embed:0000">',
    ].join('')
    const { load, loadResource, unzlibs } = stub({
      book: { sections: [section(html)] },
      resources: { 0: png.slice().buffer, 11: png },
    })
    const draft = await openMobi(file(), { load })
    expect(draft.pictures).toEqual([
      { key: 'mobi/1', bytes: png, type: 'image/png' },
      { key: 'mobi/12', bytes: png, type: 'image/png' },
      { key: 'mobi/7', problem: 'missing' },
      { key: 'kindle:embed:0000', problem: 'missing' },
    ])
    const images = draft.chapters[0]?.blocks.flatMap((b) => (b.type === 'image' ? [[b.image, b.alt]] : []))
    expect(images?.slice(0, 4)).toEqual([
      [1, 'MOBI 6'],
      [2, 'KF8'],
      [1, ''],
      [3, 'Lost'],
    ])
    expect(loadResource.mock.calls).toEqual([[0], [11], [6]])
    /** Fonts aren't kept, so nothing is decompressed for them. */
    await expect(unzlibs[0]?.(new Uint8Array())).rejects.toThrow()
  })

  it('keeps a KF8 file’s SVG pictures, and the picture inside one that only frames it', async () => {
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><title>Steps</title></svg>'
    const frame =
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><image xlink:href="kindle:embed:0001"/></svg>'
    const flows: Record<number, string> = { 4: drawing, 10: frame, 11: 'p { margin: 0 }' }
    const html = [
      '<p>Pictures.</p>',
      '<img src="kindle:flow:0004?mime=image/svg+xml">',
      '<img src="kindle:flow:0004?mime=image/svg+xml" alt="Three steps">',
      '<p><img src="kindle:flow:000A?mime=image/svg+xml"></p>',
      '<img src="kindle:flow:0009?mime=image/svg+xml" alt="Lost">',
      '<img src="kindle:flow:000B?mime=image/svg+xml" alt="No drawing">',
    ].join('')
    const draft = await open({
      book: {
        sections: [section(html)],
        /** foliate throws here at once, not through the promise, for a part the file doesn't have. */
        loadFlow: (index) => {
          const flow = flows[index]
          if (!flow) throw new TypeError('no such flow')
          return Promise.resolve(new TextEncoder().encode(flow))
        },
      },
      resources: { 0: png },
    })
    const images = draft.chapters[0]?.blocks.flatMap((b) => (b.type === 'image' ? [b] : []))
    expect(images?.map(({ image, alt }) => [draft.pictures[image - 1], alt])).toEqual([
      [expect.objectContaining({ bytes: new TextEncoder().encode(drawing), type: 'image/svg+xml' }), 'Steps'],
      [expect.objectContaining({ type: 'image/svg+xml' }), 'Three steps'],
      [{ key: 'mobi/1', bytes: png, type: 'image/png' }, ''],
      [expect.objectContaining({ problem: 'missing' }), 'Lost'],
      [expect.objectContaining({ problem: 'missing' }), 'No drawing'],
    ])
  })

  it('keeps the cover, and goes without one that won’t load', async () => {
    const cover = image('cover.jpg')
    const kept = await open({ book: { getCover: async () => new Blob([cover]) } })
    expect(kept.cover).toMatchObject({ bytes: cover, from: 'mobi' })
    const without = await open({
      book: {
        getCover: async () => {
          throw new RangeError('Record index out of bounds')
        },
      },
    })
    expect(without.cover).toBeNull()
  })
})

describe('openMobi: details', () => {
  it('passes on the metadata as foliate decoded it, the ISBN and the direction', async () => {
    const draft = await open({
      headers: { palmdoc: { encryption: 0 }, exth: { isbn: '9780141439518', pageProgressionDirection: 'rtl' } },
      book: {
        metadata: {
          title: 'A &lt; B',
          author: ['Ada Tester', 'Ben Writer'],
          publisher: 'Tester Press',
          language: ['fr-CA', 'en'],
          published: '2019-06-01',
          description: '<p>About it.</p>',
        },
      },
    })
    expect(draft).toMatchObject({
      title: 'A &lt; B',
      author: 'Ada Tester, Ben Writer',
      language: 'fr-CA',
      pageProgression: 'rtl',
      details: {
        publisher: 'Tester Press',
        publishedYear: 2019,
        description: 'About it.',
        isbn: '9780141439518',
      },
    })
  })

  it('falls back when the file says little', async () => {
    const draft = await open({
      headers: { palmdoc: { encryption: 0 }, exth: null },
      book: { metadata: { title: '', language: 'de' } },
    })
    expect(draft).toMatchObject({ title: 'tides', author: '', language: 'de', pageProgression: null })
    const other = await open({
      headers: { palmdoc: { encryption: 0 }, exth: { pageProgressionDirection: 'default' } },
      book: { metadata: {} },
    })
    expect(other).toMatchObject({ title: 'tides', language: 'en', pageProgression: null })
  })
})

describe('loadFoliateMobi', () => {
  it('loads foliate-js’s MOBI reader', async () => {
    const { isMOBI, MOBI } = await loadFoliateMobi()
    expect(await isMOBI(new File(['plain text'], 'a.mobi'))).toBe(false)
    expect(MOBI).toBeTypeOf('function')
  })
})
