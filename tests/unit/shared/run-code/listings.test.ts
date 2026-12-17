import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { renderBlocks } from '~/shared/import/render'
import { chapterListings, listingsBefore, pageListings } from '~/shared/run-code/listings'

const code = (text: string, lang?: 'python' | 'sql' | 'javascript') => ({ type: 'code' as const, text, lang })
/** A page's HTML as an import renders it. */
const pageOf = (...blocks: Parameters<typeof renderBlocks>[0]) =>
  renderBlocks(blocks)
    .map((block) => block.html)
    .join('')

describe('pageListings', () => {
  it('gives the runnable listings with the numbers their Run buttons have, and their code decoded', () => {
    const html = pageOf(
      code('x = 1 if a < b and b > c else "&amp;"', 'python'),
      code('no language'),
      code('select 1\nwhere 1 <> 2;', 'sql'),
      code("print('é')\n\n  # indented", 'python'),
    )
    expect(pageListings(html)).toEqual([
      { number: 1, lang: 'python', code: 'x = 1 if a < b and b > c else "&amp;"' },
      { number: 2, lang: 'sql', code: 'select 1\nwhere 1 <> 2;' },
      { number: 3, lang: 'python', code: "print('é')\n\n  # indented" },
    ])
  })

  it('counts no listing in a language Folio doesn’t run, and takes none from a book’s own text', () => {
    const html = `<pre data-lang="ruby">puts 1</pre>${pageOf(
      { type: 'paragraph', runs: [{ text: '<pre data-lang="python">print(1)</pre>' }] } as never,
      code('<pre data-lang="sql">select 1</pre>', 'python'),
    )}`
    expect(pageListings(html)).toEqual([{ number: 1, lang: 'python', code: '<pre data-lang="sql">select 1</pre>' }])
    expect(pageListings('<p>No code.</p>')).toEqual([])
  })

  it('gives the code a page’s Run button reads from the listing’s text', () => {
    const html = pageOf(code('a & b && "c" < \'d\' > e &lt; &#39; &nbsp; \n\tend', 'python'), code('1', 'javascript'))
    const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`)
    const shown = [...document.querySelectorAll('pre[data-lang]')].map((pre) => pre.textContent)
    expect(pageListings(html).map((listing) => listing.code)).toEqual(shown)
  })
})

describe('chapterListings and listingsBefore', () => {
  const chapter = {
    slug: 'plots',
    pages: [pageOf(code('a = 1', 'python'), code('select 1', 'sql')), '<p>Words.</p>', pageOf(code('a + 1', 'python'))],
  }

  it('gives every listing of a chapter, keyed by its page’s address and its number there', () => {
    expect(chapterListings('notes', chapter)).toEqual([
      { key: '/read/notes/plots#1', page: 1, number: 1, lang: 'python', code: 'a = 1' },
      { key: '/read/notes/plots#2', page: 1, number: 2, lang: 'sql', code: 'select 1' },
      { key: '/read/notes/plots/3#1', page: 3, number: 1, lang: 'python', code: 'a + 1' },
    ])
  })

  it('keeps those before a listing, and refuses one the chapter doesn’t have', () => {
    const listings = chapterListings('notes', chapter)
    expect(listingsBefore(listings, '/read/notes/plots#1')).toEqual([])
    expect(listingsBefore(listings, '/read/notes/plots/3#1')).toEqual(listings.slice(0, 2))
    expect(() => listingsBefore(listings, '/read/notes/plots/2#1')).toThrow('no longer in its chapter')
  })
})
