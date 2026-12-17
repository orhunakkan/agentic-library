import { describe, expect, it } from 'vitest'
import type { BookBlock } from '~/shared/import/blocks'
import { PAGE_MAX, PAGE_MIN, paginate } from '~/shared/import/paginate'
import { type Block, renderBlocks } from '~/shared/import/render'

function blocks(...specs: (number | 'h')[]): Block[] {
  return specs.map((spec, i) =>
    spec === 'h'
      ? { html: `<h2 data-b="${i}">H</h2>`, words: 1, heading: true }
      : { html: `<p data-b="${i}">${spec}</p>`, words: spec, heading: false },
  )
}

function pageBlocks(pages: string[], source: Block[]): number[][] {
  return pages.map((page) => {
    const parts = page.match(/<(p|h2) data-b="\d+">[^<]*<\/\1>/g) ?? []
    expect(parts.join('')).toBe(page)
    return parts.map((part) => source.findIndex((b) => b.html === part))
  })
}

function pageWords(pages: string[], source: Block[]): number[] {
  return pageBlocks(pages, source).map((ids) => ids.reduce((sum, id) => sum + (source[id]?.words ?? 0), 0))
}

describe('paginate', () => {
  it('makes no pages from an empty chapter (handleChapter turns that into a 400)', () => {
    expect(paginate([])).toEqual([])
  })

  it('keeps a chapter of at most PAGE_MAX words on one page, in order', () => {
    const source = blocks(200, 'h', 300, PAGE_MAX - 501)
    expect(paginate(source)).toEqual([source.map((b) => b.html).join('')])
  })

  it('lands every page in the 450–650 word range when the blocks allow it', () => {
    const source = blocks(...Array.from({ length: 40 }, () => 60))
    const words = pageWords(paginate(source), source)
    expect(words.length).toBeGreaterThan(1)
    for (const count of words) {
      expect(count).toBeGreaterThanOrEqual(PAGE_MIN)
      expect(count).toBeLessThanOrEqual(PAGE_MAX)
    }
  })

  it('breaks only between blocks, and keeps every block once and in order', () => {
    const source = blocks(120, 333, 90, 410, 75, 260, 515, 40, 300)
    const pages = paginate(source)
    expect(pages.join('')).toBe(source.map((b) => b.html).join(''))
    expect(pageBlocks(pages, source).flat()).toEqual(source.map((_, i) => i))
  })

  it('puts one block over PAGE_MAX on a page of its own', () => {
    const source = blocks(500, 1000, 500)
    expect(pageBlocks(paginate(source), source)).toEqual([[0], [1], [2]])
  })

  it('never joins a block to an oversized one past three pages of words', () => {
    const source = blocks(2000, 10)
    expect(pageBlocks(paginate(source), source)).toEqual([[0], [1]])
  })

  it('picks the least-deviation partition, not greedy-full-then-tiny', () => {
    const source = blocks(100, 100, 100, 100, 100, 100, 100, 100)
    expect(pageWords(paginate(source), source)).toEqual([400, 400])
  })

  it('never ends a page on a heading when another break exists', () => {
    const source = blocks(649, 'h', 650)
    expect(pageBlocks(paginate(source), source)).toEqual([[0], [1, 2]])
  })
})

describe('notes on a page', () => {
  const noted = (words: number, ...notes: string[]): Block => ({
    html: `<p>${notes.map((_, i) => `<sup class="note-ref"><button type="button" data-note aria-label="Note ${i === 0 ? '*' : '&lt;&quot;'}">${i === 0 ? '*' : '&lt;"'}</button></sup>`).join('')}</p>`,
    words,
    heading: false,
    notes: notes.map((n) => `<p>${n}</p>`),
  })
  const plain = (words: number): Block => ({ html: '<p>plain</p>', words, heading: false })

  it('numbers each note marker and lists the notes at the end of the page', () => {
    expect(paginate([noted(10, 'one', 'two'), plain(5), noted(10, 'three')])).toEqual([
      '<p><sup class="note-ref"><button type="button" data-note="1" aria-label="Note *">*</button></sup>' +
        '<sup class="note-ref"><button type="button" data-note="2" aria-label="Note &lt;&quot;">&lt;"</button></sup></p>' +
        '<p>plain</p>' +
        '<p><sup class="note-ref"><button type="button" data-note="3" aria-label="Note *">*</button></sup></p>' +
        '<aside class="notes" role="doc-endnotes" aria-label="Notes"><ol>' +
        '<li data-note-body="1" data-mark="*"><p>one</p></li>' +
        '<li data-note-body="2" data-mark="&lt;&quot;"><p>two</p></li>' +
        '<li data-note-body="3" data-mark="*"><p>three</p></li>' +
        '</ol></aside>',
    ])
  })

  it('starts the numbers again on each page, and lists a note on the page of its reference', () => {
    const pages = paginate([plain(500), noted(100, 'first page'), plain(500), noted(100, 'second page')])
    expect(pages).toHaveLength(2)
    expect(pages[0]).toContain('data-note="1"')
    expect(pages[0]).toContain('<li data-note-body="1" data-mark="*"><p>first page</p></li>')
    expect(pages[0]).not.toContain('second page')
    expect(pages[1]).toContain('data-note="1"')
    expect(pages[1]).toContain('<li data-note-body="1" data-mark="*"><p>second page</p></li>')
    expect(pages[1]).not.toContain('first page')
  })

  it('adds no list to a page without notes', () => {
    const pages = paginate([plain(600), noted(600, 'n')])
    expect(pages).toHaveLength(2)
    expect(pages[0]).toBe('<p>plain</p>')
    expect(pages[0]).not.toContain('<aside')
  })
})

describe('pages of Japanese', () => {
  it('hold about 900 to 1,300 characters each', () => {
    const sentence = '吾輩は猫である。名前はまだ無い。'
    const paragraphs = Array.from(
      { length: 100 },
      (): BookBlock => ({
        type: 'paragraph',
        runs: [{ text: sentence.repeat(5) }],
      }),
    )
    const pages = paginate(renderBlocks(paragraphs))
    expect(pages.length).toBeGreaterThan(4)
    for (const page of pages) {
      const { length } = page.replace(/<[^>]+>|。/g, '')
      expect(length).toBeGreaterThanOrEqual(900)
      expect(length).toBeLessThanOrEqual(1300)
    }
  })
})
