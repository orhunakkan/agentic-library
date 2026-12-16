import { readFileSync } from 'node:fs'
import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import type { ReadabilityResult } from '~/shared/articles/article-draft'
import { readDocument } from '~/shared/articles/read-document'

const ADDRESS = 'https://example.com/a/page'
const PROSE = `<p>${'A sentence of a letter, long enough to be read. '.repeat(20)}</p>`

const read = (body: string, head = '') =>
  readDocument(parseHTML(`<html><head>${head}</head><body><article>${body}</article></body></html>`).document, ADDRESS)

describe('readDocument', () => {
  it('finds the article a browser’s document gives: its title, author, site and date', () => {
    const { finalUrl, result } = JSON.parse(readFileSync('tests/fixtures/articles/news.readability.json', 'utf8')) as {
      finalUrl: string
      result: ReadabilityResult
    }
    const { document } = parseHTML(readFileSync('tests/fixtures/articles/news.html', 'utf8'))
    const { title, byline, excerpt, siteName, lang, publishedTime, pageTitle, content } = result
    const found = readDocument(document, finalUrl)
    expect(found).toEqual({
      ...{ title, byline, excerpt, siteName, lang, publishedTime, pageTitle },
      content: expect.any(String),
    })
    /** The two write an element's attributes in another order, so only the length is the same. */
    expect(found?.content?.length).toBe(content?.length)
  })

  it('keeps a listing’s language, which the class that names it is dropped with', () => {
    const listing = '<pre><code class="language-python">print(1)</code></pre>'
    const content = read(`${PROSE}${listing}${PROSE}<pre>plain</pre>`)?.content ?? ''
    expect(content).toContain('<pre data-code-language="python">')
    expect(content).toContain('<pre>plain</pre>')
    expect(content).not.toContain('class="language-python"')
  })

  it('reads links against the page’s address, whatever its own <base> says', () => {
    const content = read(`${PROSE}<p><a href="next">Next</a></p>`, '<base href="https://evil.example/">')?.content
    expect(content).toContain('href="https://example.com/a/next"')
  })

  it('answers null for a page with no article', () => {
    expect(read('')).toBeNull()
  })
})
