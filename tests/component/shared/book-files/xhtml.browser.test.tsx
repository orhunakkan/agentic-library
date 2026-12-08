import { describe, expect, it } from 'vitest'
import { pageToXhtml } from '~/shared/book-files/xhtml'
import { EVERY_KIND, paragraph, prose, storedPages } from '../../../support/shared/book-pages'

/** A chapter file's document around `body`, as the EPUB builder writes one. */
const chapterDocument = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en"><head><title>A chapter</title></head><body><h1>A chapter</h1>${body}</body></html>`

/** The browser's XML parser, which is strict: a document that isn't well-formed XML parses to a `parsererror`. */
function parseXhtml(body: string): Document {
  return new DOMParser().parseFromString(chapterDocument(body), 'application/xhtml+xml')
}

const context = (page: number) => ({
  page,
  chapterFile: (place: number) => (place === 2 ? 'chapter-0002.xhtml' : null),
  imageFile: (n: number) => (n === 1 || n === 3 ? `../images/${n}.png` : null),
})

describe('stored pages as XHTML', () => {
  it('parse as XML, with every kind of block the renderer writes', () => {
    const pages = storedPages(EVERY_KIND, [1, 2, 3])
    const body = pages.map((html, i) => pageToXhtml(html, context(i + 1)).body).join('')
    const document = parseXhtml(body)
    expect(document.getElementsByTagName('parsererror')).toHaveLength(0)
    expect(document.querySelectorAll('img')).toHaveLength(2)
    expect(document.querySelector('math')?.namespaceURI).toBe('http://www.w3.org/1998/Math/MathML')
    expect(document.querySelector('aside')?.getAttributeNS('http://www.idpf.org/2007/ops', 'type')).toBe('footnote')
  })

  it('parse as one document when a chapter’s pages are joined, with no id used twice', () => {
    const notes = (n: number) => paragraph({ text: `Claim ${n}` }, { note: String(n), body: [[{ text: `Note ${n}` }]] })
    const blocks = Array.from({ length: 6 }, (_, i) => [prose(300), notes(i)]).flat()
    const pages = storedPages(blocks)
    expect(pages.length).toBeGreaterThan(1)
    const document = parseXhtml(pages.map((html, i) => pageToXhtml(html, context(i + 1)).body).join(''))
    expect(document.getElementsByTagName('parsererror')).toHaveLength(0)
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    expect(ids).toHaveLength(12)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('show a page that isn’t XML as a parse error, so the check above can fail', () => {
    const [page] = storedPages([paragraph({ text: 'a' }, { br: true }, { text: 'b' })])
    expect(parseXhtml(page ?? '').getElementsByTagName('parsererror').length).toBeGreaterThan(0)
  })
})
