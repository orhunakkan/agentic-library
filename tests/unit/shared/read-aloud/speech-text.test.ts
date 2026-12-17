import { describe, expect, it } from 'vitest'
import type { Block, ChapterBook, PagedBook } from '~/shared/content/schema.ts'
import { chapterPageText, pagedPageText } from '~/shared/highlights/page-text.ts'
import {
  chapterPageBlocks,
  pagedPageBlocks,
  type SpeechPageText,
  speechChapter,
} from '~/shared/read-aloud/speech-text.ts'
import { servedBooks } from '../../../fixtures/served-books'

function expectWellFormed(page: SpeechPageText, where: string) {
  let last = 0
  for (const b of page.blocks) {
    expect(b.start, where).toBeGreaterThanOrEqual(last)
    expect(b.end, where).toBeGreaterThan(b.start)
    expect(b.end, where).toBeLessThanOrEqual(page.text.length)
    last = b.end
  }
}

const spans = (page: SpeechPageText) => page.blocks.map((b) => [page.text.slice(b.start, b.end), b.kind])

describe('every page the app serves', () => {
  it('reads the same text as highlights, with well-formed block spans', () => {
    let pages = 0
    for (const { file, book } of servedBooks()) {
      if (book.kind === 'chapter') {
        for (const chapter of book.chapters) {
          for (const [i, html] of chapter.pages.entries()) {
            const page = chapterPageBlocks(html)
            const where = `${file} ${chapter.slug} p.${i + 1}`
            expect(page.text, where).toBe(chapterPageText(html))
            expectWellFormed(page, where)
            pages++
          }
        }
      } else {
        for (const p of book.pages) {
          const page = pagedPageBlocks(p.blocks)
          expect(page.text, `${file} p.${p.pageNumber}`).toBe(pagedPageText(p.blocks))
          expectWellFormed(page, `${file} p.${p.pageNumber}`)
          pages++
        }
      }
    }
    expect(pages).toBeGreaterThan(250)
  })
})

describe('chapterPageBlocks', () => {
  it('decodes entities per text chunk, as chapterPageText does', () => {
    const page = chapterPageBlocks('<p>a &amp; b &lt;c&gt; &#8217;x&nbsp;y</p>')
    expect(page.text).toBe('a & b <c> ’x y')
    expect(spans(page)).toEqual([['a & b <c> ’x y', 'text']])
  })

  it('marks headings and code, and keeps escaped markup in code', () => {
    const page = chapterPageBlocks('<h3>Bindings</h3><p>Text.</p><pre>if (a &lt; b) {\n  go()\n}</pre>')
    expect(spans(page)).toEqual([
      ['Bindings', 'heading'],
      ['Text.', 'text'],
      ['if (a < b) {\n  go()\n}', 'code'],
    ])
  })

  it('reads inline code and emphasis inside the sentence they sit in', () => {
    expect(spans(chapterPageBlocks('<p>The <code>=</code> operator, <em>always</em>.</p>'))).toEqual([
      ['The = operator, always.', 'text'],
    ])
  })

  it('gives nested lists a span per item, cutting the parent item around the nested list', () => {
    const page = chapterPageBlocks('<ul><li>one<ul><li>inner</li></ul> after</li><li>two</li></ul>')
    expect(page.text).toBe('oneinner aftertwo')
    expect(spans(page)).toEqual([
      ['one', 'text'],
      ['inner', 'text'],
      [' after', 'text'],
      ['two', 'text'],
    ])
  })

  it('gives each table cell its own span', () => {
    const page = chapterPageBlocks(
      '<table><thead><tr><th>Name</th><th>Type</th></tr></thead><tbody><tr><td>x</td><td>number</td></tr></tbody></table>',
    )
    expect(spans(page).map(([t]) => t)).toEqual(['Name', 'Type', 'x', 'number'])
  })

  it('reads paragraphs inside a quotation, and the verse and question paragraphs', () => {
    expect(spans(chapterPageBlocks('<blockquote><p>First.</p><p>Second.</p></blockquote>'))).toEqual([
      ['First.', 'text'],
      ['Second.', 'text'],
    ])
    expect(spans(chapterPageBlocks('<p class="question">Why?</p><p class="verse">Line one<br>line two</p>'))).toEqual([
      ['Why?', 'text'],
      ['Line one', 'text'],
      ['line two', 'text'],
    ])
  })

  it('marks a note’s marker and the notes list to be skipped, keeping their text where highlights count it', () => {
    const html =
      '<p>One mind<sup class="note-ref"><button type="button" data-note="1" aria-label="Note 7">7</button></sup> for all.</p>' +
      '<aside class="notes" role="doc-endnotes"><ol><li data-note-body="1" data-mark="7"><p>Said in <em>1841</em>.</p></li></ol></aside>'
    const page = chapterPageBlocks(html)
    expect(page.text).toBe(chapterPageText(html))
    expect(spans(page)).toEqual([
      ['One mind', 'text'],
      ['7', 'skip'],
      [' for all.', 'text'],
      ['Said in 1841.', 'skip'],
    ])
  })

  it('marks bracketed and superscript citations to be skipped, joined to the sentence they sit in', () => {
    const html = '<p>Cats purr.[1] Dogs<sup>12</sup> bark<sup>[3]</sup> at x<sup>2</sup> and 10<sup>6</sup>.</p>'
    const page = chapterPageBlocks(html)
    expect(page.text).toBe(chapterPageText(html))
    expectWellFormed(page, 'citations')
    expect(page.blocks.map((b) => [page.text.slice(b.start, b.end), b.kind, b.joins])).toEqual([
      ['Cats purr.', 'text', undefined],
      ['[1]', 'skip', true],
      [' Dogs', 'text', true],
      ['12', 'skip', true],
      [' bark', 'text', true],
      ['[3]', 'skip', true],
      [' at x2 and 106.', 'text', true],
    ])
  })

  it('skips the space before a citation that punctuation follows, so the mark is said with its word', () => {
    expect(spans(chapterPageBlocks('<p>Dogs bark [2, 3]. So [4] do seals.</p>'))).toEqual([
      ['Dogs bark', 'text'],
      [' [2, 3]', 'skip'],
      ['. So ', 'text'],
      ['[4]', 'skip'],
      [' do seals.', 'text'],
    ])
  })

  it('skips superscript citations side by side, and a bracketed one whose number is marked up', () => {
    expect(spans(chapterPageBlocks('<p>Seals<sup>1</sup><sup>2</sup> bark [<em>3</em>] too.</p>'))).toEqual([
      ['Seals', 'text'],
      ['12', 'skip'],
      [' bark ', 'text'],
      ['[3]', 'skip'],
      [' too.', 'text'],
    ])
  })

  it('skips a superscript citation beside a note’s marker or a bracketed one, but not a formula’s exponent', () => {
    const marker = '<sup class="note-ref"><button type="button" data-note="1">1</button></sup>'
    const unsaid = (html: string) =>
      spans(chapterPageBlocks(html))
        .filter(([, kind]) => kind !== 'skip')
        .map(([text]) => text)
    expect(unsaid(`<p>Word${marker}<sup>2</sup> more.</p>`)).toEqual(['Word', ' more.'])
    expect(unsaid('<p>Word[1]<sup>2</sup> more.</p>')).toEqual(['Word', ' more.'])
    expect(unsaid('<p>Word [1]<sup>2</sup> more.</p>')).toEqual(['Word ', ' more.'])
    expect(unsaid('<p>So <math><mi>sin</mi></math><sup>2</sup> grows.</p>')).toEqual(['So ', 'sin', '2 grows.'])
  })

  it('skips citations apart by spaces as one, with the space before them when punctuation follows', () => {
    expect(spans(chapterPageBlocks('<p>Seals bark [1] [2].</p>'))).toEqual([
      ['Seals bark', 'text'],
      [' [1] [2]', 'skip'],
      ['.', 'text'],
    ])
  })

  it('looks for the word before a superscript in its own block only', () => {
    expect(spans(chapterPageBlocks('<p>Sources</p><p><sup>1</sup> Smith</p>'))).toEqual([
      ['Sources', 'text'],
      ['1 Smith', 'text'],
    ])
  })

  it('skips nothing in inline code, a code block or a formula', () => {
    expect(
      spans(
        chapterPageBlocks(
          '<p>Use <code>list[0]</code> or <code>list<sup>1</sup></code>.</p><pre>a[1]</pre><pre><code>b[2]</code></pre>' +
            '<p>So <math><mi>set</mi><mtext>[3]</mtext></math>.</p>',
        ),
      ),
    ).toEqual([
      ['Use list[0] or list1.', 'text'],
      ['a[1]', 'code'],
      ['b[2]', 'code'],
      ['So ', 'text'],
      ['set[3]', 'math'],
      ['.', 'text'],
    ])
  })

  it('marks a formula as maths to say by its alt text, or as an equation, keeping its text in place', () => {
    const html =
      '<p>So <math alttext="x squared"><msup><mi>x</mi><mn>2</mn></msup></math> grows.</p><p><math display="block"><mi>y</mi></math></p>'
    const page = chapterPageBlocks(html)
    expect(page.text).toBe(chapterPageText(html))
    expect(page.blocks.map((b) => [page.text.slice(b.start, b.end), b.kind, b.say])).toEqual([
      ['So ', 'text', undefined],
      ['x2', 'math', 'x squared'],
      [' grows.', 'text', undefined],
      ['y', 'math', 'equation'],
    ])
  })

  it('reads text outside any block as prose, and gives nothing for an empty page', () => {
    expect(spans(chapterPageBlocks('loose'))).toEqual([['loose', 'text']])
    expect(chapterPageBlocks('')).toEqual({ text: '', blocks: [] })
    expect(chapterPageBlocks('<p></p>').blocks).toEqual([])
  })
})

describe('pagedPageBlocks', () => {
  const blocks: Block[] = [
    { id: 'b1', type: 'heading', alignment: 'center', depth: 2, content: [{ type: 'text', text: 'On Doubt' }] },
    {
      id: 'b2',
      type: 'paragraph',
      alignment: 'justify',
      content: [
        { type: 'text', text: 'The ' },
        { type: 'text', text: 'Sufis', gloss: 'mystics' },
        { type: 'footnoteRef', refId: 'fn_1', text: '1' },
        { type: 'text', text: ' said ' },
        { type: 'arabic', text: 'بسم الله' },
        { type: 'text', text: '.' },
      ],
    },
    { id: 'b3', type: 'paragraph', alignment: 'justify', content: [{ type: 'footnoteRef', refId: 'x', text: '2' }] },
  ]

  it('gives a span per block in the offsets pagedPageText counts, footnote references left out', () => {
    const page = pagedPageBlocks(blocks)
    expect(page.text).toBe(pagedPageText(blocks))
    expect(spans(page)).toEqual([
      ['On Doubt', 'heading'],
      ['The Sufis said بسم الله.', 'text'],
    ])
  })

  it('marks bracketed citations to be skipped, joined to the sentence they sit in', () => {
    const cited: Block[] = [
      { id: 'b1', type: 'heading', alignment: 'center', depth: 2, content: [{ type: 'text', text: 'On Doubt [1]' }] },
      {
        id: 'b2',
        type: 'paragraph',
        alignment: 'justify',
        content: [{ type: 'text', text: 'He doubted.[2–4] Then he knew.' }],
      },
    ]
    const page = pagedPageBlocks(cited)
    expect(page.text).toBe(pagedPageText(cited))
    expect(page.blocks.map((b) => [page.text.slice(b.start, b.end), b.kind, b.joins])).toEqual([
      ['On Doubt ', 'heading', undefined],
      ['[1]', 'skip', true],
      ['He doubted.', 'text', undefined],
      ['[2–4]', 'skip', true],
      [' Then he knew.', 'text', true],
    ])
  })
})

describe('speechChapter', () => {
  const chapterBook: ChapterBook = {
    kind: 'chapter',
    slug: 'essays',
    chapters: [
      { id: 'ch_1', slug: 'history', title: 'History', pages: ['<p>One.</p>', '<p>Two.</p>'] },
      { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: ['<p>Three.</p>'] },
    ],
  }
  const block = (n: number): Block => ({
    id: `b${n}`,
    type: 'paragraph',
    alignment: 'justify',
    content: [{ type: 'text', text: `Page ${n}.` }],
  })
  const pagedBook: PagedBook = {
    kind: 'paged',
    slug: 'confessions',
    startPage: 5,
    endPage: 10,
    chapters: [
      { id: 'c1', title: 'Introduction', startPage: 7, endPage: 8, children: [] },
      { id: 'c2', title: 'The Search', startPage: 9, endPage: 10, children: [] },
    ],
    pages: [5, 6, 7, 8, 9, 10].map((pageNumber) => ({ pageNumber, blocks: [block(pageNumber)], footnotes: [] })),
  }

  it("gives a chapter book's chapter with its pages, hrefs and labels", () => {
    const chapter = speechChapter(chapterBook, 0)
    expect(chapter).toMatchObject({ index: 0, slug: 'history', title: 'History', number: 1, chapterCount: 2 })
    expect(chapter?.pages.map((p) => [p.position, p.href, p.label, p.text])).toEqual([
      [{ chapter: 'history', page: 1 }, '/read/essays/history', 'Ch. 1 · p. 1', 'One.'],
      [{ chapter: 'history', page: 2 }, '/read/essays/history/2', 'Ch. 1 · p. 2', 'Two.'],
    ])
  })

  it("gives a paged chapter its own printed pages, and never the front matter the reader can't show", () => {
    const first = speechChapter(pagedBook, 0)
    expect(first).toMatchObject({ index: 0, slug: null, title: 'Introduction', number: null, chapterCount: 2 })
    expect(first?.pages.map((p) => [p.position, p.href, p.label])).toEqual([
      [{ printedPage: 7 }, '/read/confessions/7', 'p. 7'],
      [{ printedPage: 8 }, '/read/confessions/8', 'p. 8'],
    ])
    expect(speechChapter(pagedBook, 1)?.pages.map((p) => p.text)).toEqual(['Page 9.', 'Page 10.'])
  })

  it('is null for a chapter that is not there', () => {
    for (const index of [-1, 2, 1.5, Number.NaN]) {
      expect(speechChapter(chapterBook, index)).toBeNull()
      expect(speechChapter(pagedBook, index)).toBeNull()
    }
  })
})

describe('a figure read aloud', () => {
  it('reads its caption as one paragraph, and nothing of the picture', () => {
    const html =
      '<p>Before.</p><figure><a href="/p"><img src="/p" alt="A map of the bay" width="10" height="10" loading="lazy" ' +
      'decoding="async"></a><figcaption>The <em>bay</em> at dawn</figcaption></figure>' +
      '<figure><a href="/q" aria-label="View picture"><img src="/q" alt="" width="10" height="10" loading="lazy" decoding="async"></a></figure>'
    const page = chapterPageBlocks(html)
    expect(page.text).toBe(chapterPageText(html))
    expect(spans(page)).toEqual([
      ['Before.', 'text'],
      ['The bay at dawn', 'text'],
    ])
  })
})

describe('furigana', () => {
  it('is not said, and leaves its sentence in one block', () => {
    const page = chapterPageBlocks('<p>私は<ruby>漢字<rt data-highlight-skip>かんじ</rt></ruby>を読む。</p><p>次。</p>')
    expect(spans(page)).toEqual([
      ['私は漢字を読む。', 'text'],
      ['次。', 'text'],
    ])
  })
})
