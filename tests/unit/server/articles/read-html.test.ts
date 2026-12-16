import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readHtml } from '~/server/articles/read-html'
import { draftArticle, type ReadabilityResult } from '~/shared/articles/article-draft'
import type { BookBlock } from '~/shared/import/blocks'

const fixture = (name: string) => readFileSync(`tests/fixtures/articles/${name}`, 'utf8')

const PROSE = `<p>${'A sentence of a letter, long enough to be read. '.repeat(20)}</p>`
const ADDRESS = 'https://example.com/letters/1'

function drafted(html: string, title?: string) {
  const result = readHtml(html, ADDRESS, title)
  if (!result.ok) throw new Error(result.problem)
  return result.draft
}

const textOf = (blocks: readonly BookBlock[]) => JSON.stringify(blocks)

describe('readHtml', () => {
  it.each(['blog', 'news'])('reads the %s page into the draft the browser’s reading of it makes', (name) => {
    const { finalUrl, result } = JSON.parse(fixture(`${name}.readability.json`)) as {
      finalUrl: string
      result: ReadabilityResult
    }
    const read = readHtml(fixture(`${name}.html`), finalUrl)
    expect(read.ok).toBe(true)
    expect(read).toEqual(draftArticle(result, finalUrl))
  })

  it('reads HTML that is only part of a page, and puts the title given in place of the page’s', () => {
    const { book } = drafted(`<article><h1>A letter</h1>${PROSE}</article>`, 'From Ada')
    expect(book.title).toBe('From Ada')
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(['From Ada'])
    expect(textOf(book.chapters[0]?.blocks ?? [])).toContain('long enough to be read')
    const page = `<html><head><title>The page’s own title, at some length</title></head><body>${PROSE}</body></html>`
    expect(drafted(page).book.title).toBe('The page’s own title, at some length')
    expect(drafted(page, 'Mine').book.title).toBe('Mine')
  })

  it('names a page with no title by its site', () => {
    expect(drafted(PROSE).book.title).toBe('example.com')
  })

  it('reads a page that leaves out the tags HTML lets it: <html>, <head> and <body>', () => {
    const title = 'Letters from a long summer'
    for (const html of [
      `<!doctype html><meta charset="utf-8"><title>${title}</title>${PROSE}`,
      `<!doctype html>\n<!-- <html> -->\n<HTML lang="de">\n<title>${title}</title>${PROSE}</HTML>`,
      `<html><head><title>${title}</title>${PROSE}`,
      `<html><head><title>${title}</title></head>${PROSE}</html>`,
      `<html><title>${title}</title><body>${PROSE}</body></html>`,
    ]) {
      const { book } = drafted(html)
      expect(book.title, html.slice(0, 80)).toBe(title)
      expect(textOf(book.chapters[0]?.blocks ?? [])).toContain('long enough to be read')
      expect(textOf(book.chapters[0]?.blocks ?? [])).not.toContain(title)
    }
    expect(drafted(`<html lang="de">${PROSE}`).book.language).toBe('de')
  })

  it('resolves pictures against the page’s address, whatever <base> the page has', () => {
    const { pictureUrls, book } = drafted(
      `<html><head><base href="https://evil.example/"></head><body><article>${PROSE}<figure><img src="pic.jpg" width="800" height="600"></figure>${PROSE}</article></body></html>`,
    )
    expect([...pictureUrls.values()]).toEqual(['https://example.com/letters/pic.jpg'])
    expect(textOf(book.chapters[0]?.blocks ?? [])).not.toContain('evil.example')
  })

  it('keeps what follows an early </body>, as a browser moves it into the body', () => {
    const { book } = drafted(`<html><head><title>Early</title></head><body><p>First words.</p></body>${PROSE}</html>`)
    expect(book.title).toBe('Early')
    expect(textOf(book.chapters[0]?.blocks ?? [])).toContain('long enough to be read')
    expect(drafted(`<html><head></head><body></body>${PROSE}</html>`).book.chapters).toHaveLength(1)
  })

  it('leaves out what a <template> holds, which a page never shows', () => {
    const menu = '<template shadowrootmode="open"><p>Menu, Home, About and every other page of the site</p></template>'
    const { book } = drafted(`<html><head></head><body><article>${menu}${PROSE}</article></body></html>`)
    expect(JSON.stringify(book)).not.toContain('Menu')
  })

  it('answers no_article for a draft larger than any article Folio keeps', () => {
    expect(readHtml(PROSE, ADDRESS, undefined, 5_000)).toMatchObject({ ok: true })
    expect(readHtml(PROSE, ADDRESS, undefined, 1_000)).toEqual({ ok: false, problem: 'no_article' })
  })

  it('answers no_article for a page with none', () => {
    for (const html of ['', '   ', 'Just words.', '<p>Short.</p>', '<html></html>', '<!-- nothing -->'])
      expect(readHtml(html, ADDRESS), html).toEqual({ ok: false, problem: 'no_article' })
  })
})
