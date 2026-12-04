import { describe, expect, it } from 'vitest'
import { readHtmlFile } from '~/shared/import/html-file'
import { words } from '../../../fixtures/zip'

const utf8 = (text: string) => new TextEncoder().encode(text)
const page = (head: string, body: string, html = '<html>') =>
  utf8(`<!DOCTYPE html>${html}<head>${head}</head><body>${body}</body></html>`)

describe('readHtmlFile', () => {
  it('takes the title, author, language and description from the page', () => {
    const book = readHtmlFile(
      page(
        '<meta charset="utf-8"><title> The  Long Road </title><meta name="author" content="Ada Tester">' +
          '<meta name="description" content="A walk &amp; a <b>talk</b>.">',
        '<p>Text.</p>',
        '<html lang="pt_BR">',
      ),
      'saved.html',
    )
    expect(book).toMatchObject({ title: 'The Long Road', author: 'Ada Tester', language: 'pt-BR', cover: null })
    expect(book.details).toMatchObject({ description: 'A walk & a talk.', isbn: null })
  })

  it('falls back to Dublin Core names, then a lone h1, then the file name', () => {
    const dublin = readHtmlFile(
      page('<meta name="DC.title" content="Dublin"><meta name="DC.creator" content="Core Author">', '<p>x</p>'),
      'a.html',
    )
    expect(dublin).toMatchObject({ title: 'Dublin', author: 'Core Author', language: 'en' })
    expect(readHtmlFile(page('', '<h1>Only Heading</h1><p>x</p>'), 'b.htm').title).toBe('Only Heading')
    expect(readHtmlFile(page('', '<h1>One</h1><p>x</p><h1>Two</h1>'), 'saved_page.xhtml').title).toBe('saved page')
  })

  it('reads the charset the page declares, in either form', () => {
    const cyrillic = new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])
    const declared = (meta: string) =>
      new Uint8Array([
        ...utf8(`<html><head>${meta}<title>`),
        ...cyrillic,
        ...utf8('</title></head><body><p>'),
        ...cyrillic,
        ...utf8('</p></body></html>'),
      ])
    expect(readHtmlFile(declared('<meta charset="windows-1251">'), 'a.html').title).toBe('Привет')
    const old = readHtmlFile(
      declared('<meta http-equiv="Content-Type" content="text/html; charset=windows-1251">'),
      'b.html',
    )
    expect(old.chapters[0]?.blocks).toEqual([{ type: 'paragraph', runs: [{ text: 'Привет' }] }])
  })

  it('reads a page that declares UTF-16 in bytes that can’t be UTF-16 as UTF-8, as browsers do', () => {
    expect(readHtmlFile(page('<meta charset="utf-16"><title>Café</title>', '<p>x</p>'), 'a.html').title).toBe('Café')
  })

  it('reads a page with no charset that isn’t UTF-8 as Windows-1252, as browsers do', () => {
    const latin = new Uint8Array([...utf8('<title>Caf'), 0xe9, ...utf8('</title><p>na'), 0xef, ...utf8('ve</p>')])
    const book = readHtmlFile(latin, 'a.html')
    expect(book.title).toBe('Café')
    expect(book.chapters[0]?.blocks).toEqual([{ type: 'paragraph', runs: [{ text: 'naïve' }] }])
  })

  it('reads UTF-8 when the charset is missing or unknown', () => {
    expect(readHtmlFile(page('<title>Café</title>', ''), 'a.html').title).toBe('Café')
    expect(readHtmlFile(page('<meta charset="no-such-thing"><title>Café</title>', ''), 'a.html').title).toBe('Café')
  })

  it('lists the pictures it can’t keep, as missing, remote or unreadable', () => {
    const book = readHtmlFile(
      page(
        '<title>Pictures</title>',
        '<p>Text.</p><img src="page_files/photo.jpg" alt="Photo"><img src="https://example.com/a.png">' +
          '<img src="data:image/png;base64,AAAA">',
      ),
      'pictures.html',
    )
    expect(book.pictures).toEqual([
      { key: 'page_files/photo.jpg', problem: 'missing' },
      { key: 'https://example.com/a.png', problem: 'remote' },
      { key: 'data:image/png;base64,AAAA', problem: 'unreadable' },
    ])
    expect(book.chapters[0]?.blocks.filter((b) => b.type === 'image')).toHaveLength(3)
  })

  it('splits chapters at its headings, leaving out scripts and navigation', () => {
    const body =
      '<nav><a href="/">Home</a></nav><script>alert(1)</script>' +
      ['One', 'Two', 'Three'].map((t) => `<h2>${t}</h2><p>${words(150)}</p>`).join('')
    const book = readHtmlFile(page('<title>Essays</title><style>p{}</style>', body), 'essays.html')
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
    expect(JSON.stringify(book.chapters)).not.toMatch(/Home|alert/)
  })

  it('reads a fragment with no body', () => {
    const book = readHtmlFile(utf8('<p>Just a paragraph.</p>'), 'fragment.html')
    expect(book.chapters).toEqual([
      { title: 'fragment', blocks: [{ type: 'paragraph', runs: [{ text: 'Just a paragraph.' }] }] },
    ])
  })
})
