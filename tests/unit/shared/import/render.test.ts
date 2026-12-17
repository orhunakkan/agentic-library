import { describe, expect, it } from 'vitest'
import type { BookBlock, ImageBlock } from '~/shared/import/blocks'
import { pageWeight } from '~/shared/import/image'
import {
  countWords,
  escapeAttribute,
  escapeHtml,
  type RenderContext,
  renderBlock,
  renderBlocks,
  renderRuns,
} from '~/shared/import/render'

const html = (block: BookBlock) => renderBlock(block)?.html

describe('renderRuns', () => {
  it('escapes text and wraps each styled run in its one element', () => {
    expect(
      renderRuns([
        { text: '<script>&' },
        { text: '"a"', style: 'strong' },
        { br: true },
        { text: 'x<y', style: 'code' },
        { text: '2', style: 'sup' },
        { text: 'i', style: 'sub' },
        { text: 'e', style: 'em' },
      ]),
    ).toBe('&lt;script&gt;&amp;<strong>"a"</strong><br><code>x&lt;y</code><sup>2</sup><sub>i</sub><em>e</em>')
  })

  it('writes a reading over its text, inside the run’s style and link, and escapes both', () => {
    expect(
      renderRuns([
        { text: 'A&B', ruby: '<え>', style: 'strong', chapter: 2 },
        { text: '字', ruby: 'じ', chapter: 2 },
      ]),
    ).toBe(
      '<a data-chapter="2"><strong><ruby>A&amp;B<rt data-highlight-skip>&lt;え&gt;</rt></ruby></strong><ruby>字<rt data-highlight-skip>じ</rt></ruby></a>',
    )
  })

  it('makes one link of the runs next to each other that lead to the same chapter, ended by a line break', () => {
    expect(
      renderRuns([
        { text: 'See ' },
        { text: 'fixtures', style: 'code', chapter: 2 },
        { text: ' in <two>', chapter: 2 },
        { text: 'three', chapter: 3 },
        { br: true },
        { text: 'and ', chapter: 3 },
        { text: 'a draft’s link', link: 'four.md' },
      ]),
    ).toBe(
      'See <a data-chapter="2"><code>fixtures</code> in &lt;two&gt;</a><a data-chapter="3">three</a><br><a data-chapter="3">and </a>a draft’s link',
    )
  })
})

describe('renderBlock', () => {
  it('renders every block type in the reader subset', () => {
    expect(html({ type: 'heading', level: 4, runs: [{ text: 'A & B' }] })).toBe('<h4>A &amp; B</h4>')
    expect(html({ type: 'paragraph', runs: [{ text: 'p' }] })).toBe('<p>p</p>')
    expect(html({ type: 'blockquote', paragraphs: [[{ text: 'a' }], [{ text: 'b' }]] })).toBe(
      '<blockquote><p>a</p><p>b</p></blockquote>',
    )
    expect(
      html({
        type: 'list',
        ordered: true,
        items: [
          { runs: [{ text: 'a' }], lists: [{ type: 'list', ordered: false, items: [{ runs: [{ text: 'b' }] }] }] },
        ],
      }),
    ).toBe('<ol><li>a<ul><li>b</li></ul></li></ol>')
    expect(html({ type: 'table', head: [[[{ text: 'h' }]]], body: [[[{ text: 'd' }], [{ text: '<td>' }]]] })).toBe(
      '<table><thead><tr><th>h</th></tr></thead><tbody><tr><td>d</td><td>&lt;td&gt;</td></tr></tbody></table>',
    )
    expect(html({ type: 'table', head: [], body: [[[{ text: 'only body' }]]] })).toBe(
      '<table><tbody><tr><td>only body</td></tr></tbody></table>',
    )
    expect(html({ type: 'code', text: '\n\n\tif (a < b)  \n    go()\n\n' })).toBe(
      '<pre>  if (a &lt; b)\n    go()</pre>',
    )
    expect(html({ type: 'code', text: 'print(1)', lang: 'python' })).toBe('<pre data-lang="python">print(1)</pre>')
  })

  it('reads a long run of spaces inside code once, not once from each space', () => {
    const spaces = ' '.repeat(200_000)
    const start = performance.now()
    expect(html({ type: 'code', text: `a${spaces}b` })).toBe(`<pre>a${spaces}b</pre>`)
    expect(performance.now() - start).toBeLessThan(1_000)
  })

  it('weighs code by lines and marks headings', () => {
    expect(renderBlock({ type: 'code', text: 'a\nb\nc' })?.words).toBe(27)
    expect(renderBlock({ type: 'heading', level: 3, runs: [{ text: 'Two words' }] })).toMatchObject({
      words: 2,
      heading: true,
    })
  })

  it('leaves out blocks with no text', () => {
    expect(renderBlock({ type: 'paragraph', runs: [{ text: '  ' }, { br: true }] })).toBeNull()
    expect(renderBlock({ type: 'code', text: '\n \n' })).toBeNull()
    expect(renderBlock({ type: 'list', ordered: false, items: [{ runs: [] }] })).toBeNull()
    expect(
      renderBlocks([
        { type: 'paragraph', runs: [] },
        { type: 'paragraph', runs: [{ text: 'kept' }] },
      ]),
    ).toHaveLength(1)
  })

  it('never lets markup through text, whatever the text is', () => {
    const hostile = '<img src=x onerror=alert(1)><a href="javascript:x">'
    for (const block of [
      { type: 'paragraph', runs: [{ text: hostile }] },
      { type: 'heading', level: 3, runs: [{ text: hostile, style: 'em' }] },
      { type: 'code', text: hostile },
      { type: 'table', head: [], body: [[[{ text: hostile }]]] },
    ] satisfies BookBlock[]) {
      expect(html(block)).not.toMatch(/<(img|a)\b/)
    }
  })
})

describe('figures', () => {
  const context: RenderContext = {
    imageSrc: (n) => `/account/books/x/images/${n}`,
    imageSize: (n) => (n === 1 ? { width: 600, height: 330 } : n === 2 ? { width: 1320, height: 600 } : null),
  }
  const figure = (block: Omit<ImageBlock, 'type'>) => renderBlock({ type: 'image', ...block }, context)

  it('writes the picture as a link to itself, with its size and caption', () => {
    expect(figure({ image: 1, alt: 'A map', caption: [{ text: 'The ' }, { text: 'harbour', style: 'em' }] })).toEqual({
      html:
        '<figure><a href="/account/books/x/images/1"><img src="/account/books/x/images/1" alt="A map" width="600" ' +
        'height="330" loading="lazy" decoding="async"></a><figcaption>The <em>harbour</em></figcaption></figure>',
      words: pageWeight(600, 330) + 2,
      heading: false,
    })
  })

  it('labels the link when the picture has no alt text, and leaves out an empty caption', () => {
    expect(figure({ image: 2, alt: '', caption: [{ text: '  ' }] })?.html).toBe(
      '<figure><a href="/account/books/x/images/2" aria-label="View picture"><img src="/account/books/x/images/2" ' +
        'alt="" width="1320" height="600" loading="lazy" decoding="async"></a></figure>',
    )
  })

  it('shows only the caption of a picture that was left out, and nothing without one', () => {
    expect(figure({ image: 0, alt: 'x', caption: [{ text: 'Figure 3' }] })).toEqual({
      html: '<figure><figcaption>Figure 3</figcaption></figure>',
      words: 2,
      heading: false,
    })
    expect(figure({ image: 9, alt: 'x', caption: [{ text: 'Unknown' }] })?.html).toBe(
      '<figure><figcaption>Unknown</figcaption></figure>',
    )
    expect(figure({ image: 0, alt: 'x' })).toBeNull()
    expect(renderBlock({ type: 'image', image: 1, alt: 'x', caption: [{ text: 'Cap' }] })?.html).toBe(
      '<figure><figcaption>Cap</figcaption></figure>',
    )
  })

  it('escapes attributes, so alt text can never leave its quotes', () => {
    const html = figure({ image: 1, alt: '" onerror="alert(1)" <b>&' })?.html
    expect(html).toContain('alt="&quot; onerror=&quot;alert(1)&quot; &lt;b&gt;&amp;"')
    const hostile: RenderContext = { imageSrc: () => 'javascript:"x"<', imageSize: () => ({ width: 1, height: 1 }) }
    expect(renderBlock({ type: 'image', image: 1, alt: '' }, hostile)?.html).toContain(
      'href="javascript:&quot;x&quot;&lt;"',
    )
    expect(escapeAttribute(`"<>&'`)).toBe(`&quot;&lt;&gt;&amp;'`)
    expect(escapeHtml('"')).toBe('"')
  })

  it('weighs a small, a wide and a tall picture by their shown height', () => {
    const weigh = (width: number, height: number) =>
      renderBlock({ type: 'image', image: 1, alt: '' }, { imageSrc: () => '/p', imageSize: () => ({ width, height }) })
        ?.words
    expect(weigh(40, 40)).toBe(40)
    expect(weigh(1320, 600)).toBe(94)
    expect(weigh(800, 4800)).toBe(176)
  })

  it('renders a chapter with its context', () => {
    const blocks: BookBlock[] = [
      { type: 'paragraph', runs: [{ text: 'p' }] },
      { type: 'image', image: 1, alt: 'A' },
    ]
    expect(renderBlocks(blocks, context).map((b) => b.html)[1]).toContain('<img src="/account/books/x/images/1"')
    expect(renderBlocks(blocks)).toHaveLength(1)
  })
})

describe('notes', () => {
  it('writes a note as a numbered placeholder button holding its escaped marker', () => {
    expect(renderRuns([{ text: 'Said' }, { note: '<1>', body: [[{ text: 'x' }]] }, { text: '.' }])).toBe(
      'Said<sup class="note-ref"><button type="button" data-note aria-label="Note &lt;1&gt;">&lt;1&gt;</button></sup>.',
    )
  })

  it('keeps a note out of a chapter link around it', () => {
    expect(
      renderRuns([
        { text: 'See', chapter: 2 },
        { note: '1', body: [[{ text: 'x' }]] },
        { text: 'two', chapter: 2 },
      ]),
    ).toBe(
      '<a data-chapter="2">See</a><sup class="note-ref"><button type="button" data-note aria-label="Note 1">1</button></sup><a data-chapter="2">two</a>',
    )
  })

  it('gives a block the HTML of its notes in order, one <p> per paragraph, escaped', () => {
    const block = renderBlock({
      type: 'list',
      ordered: false,
      items: [
        {
          runs: [{ text: 'One' }, { note: 'a', body: [[{ text: '<b>first</b>' }], [{ text: 'again', style: 'em' }]] }],
        },
        { runs: [{ text: 'Two' }, { note: 'b', body: [[{ text: 'second' }, { br: true }, { text: 'line' }]] }] },
      ],
    })
    expect(block?.notes).toEqual(['<p>&lt;b&gt;first&lt;/b&gt;</p><p><em>again</em></p>', '<p>second<br>line</p>'])
  })

  it('counts the words of a block’s notes', () => {
    const block = renderBlock({
      type: 'paragraph',
      runs: [{ text: 'Two words' }, { note: '*', body: [[{ text: 'three more words' }]] }],
    })
    expect(block?.words).toBe(5)
  })

  it('leaves notes off a block without any', () => {
    expect(renderBlock({ type: 'paragraph', runs: [{ text: 'p' }] })).not.toHaveProperty('notes')
  })

  it('collects the notes of a table, a quote and a caption', () => {
    const note = (text: string) => ({ note: '1', body: [[{ text }]] })
    expect(renderBlock({ type: 'table', head: [[[note('h')]]], body: [[[{ text: 'd' }, note('d')]]] })?.notes).toEqual([
      '<p>h</p>',
      '<p>d</p>',
    ])
    expect(renderBlock({ type: 'blockquote', paragraphs: [[{ text: 'q' }, note('q')]] })?.notes).toEqual(['<p>q</p>'])
    expect(renderBlock({ type: 'image', image: 0, alt: '', caption: [{ text: 'Fig' }, note('c')] })?.notes).toEqual([
      '<p>c</p>',
    ])
  })
})

describe('maths', () => {
  const x2 = [
    {
      tag: 'msup' as const,
      children: [
        { tag: 'mi' as const, children: ['x'] },
        { tag: 'mn' as const, children: ['2'] },
      ],
    },
  ]

  it('writes a formula with its display, alt text and TeX only when set, escaped', () => {
    expect(renderRuns([{ math: x2 }])).toBe('<math><msup><mi>x</mi><mn>2</mn></msup></math>')
    expect(renderRuns([{ math: x2, display: true, alt: 'x "squared"', tex: 'x^2 < y' }])).toBe(
      '<math display="block" alttext="x &quot;squared&quot;" data-tex="x^2 &lt; y"><msup><mi>x</mi><mn>2</mn></msup></math>',
    )
  })

  it('counts a formula as one word per 8 characters of its text', () => {
    const long = [{ tag: 'mi' as const, children: ['abcdefghijklmnopq'] }]
    expect(renderBlock({ type: 'paragraph', runs: [{ text: 'Two words' }, { math: long }] })?.words).toBe(5)
    expect(renderBlock({ type: 'paragraph', runs: [{ math: x2 }] })?.words).toBe(1)
  })
})

describe('countWords', () => {
  it('counts the words of a page’s text and not its tags, taking an entity as one word', () => {
    expect(countWords('<p class="x">It’s <em>well-known</em> that 3 &amp; four</p><p>Five</p>')).toBe(7)
  })

  it('weighs a formula one word per 8 characters of its text', () => {
    expect(countWords('<p>Let <math><mi>abcdefghi</mi></math> be</p>')).toBe(4)
  })

  it('counts a page with no text as none', () => {
    expect(countWords('<figure><img src="a.png"></figure>')).toBe(0)
  })

  it('counts two Japanese or Chinese characters as a word, rounded up for the text, and never their readings', () => {
    expect(countWords('<p>私は猫である。</p>')).toBe(3)
    expect(countWords('<p>私は猫で</p><p>ある。名</p>')).toBe(4)
    expect(countWords('<p>コーヒー</p>')).toBe(2)
    expect(countWords('<p>人人生而自由，在尊嚴和權利上一律平等。</p>')).toBe(9)
    expect(countWords('<p><ruby>漢字<rt data-highlight-skip>かんじ</rt></ruby></p>')).toBe(1)
  })

  it('counts Korean by its words, and Latin words and numbers among Japanese as words of their own', () => {
    expect(countWords('<p>모든 인간은 태어날 때부터</p>')).toBe(4)
    expect(countWords('<p>第3章はTypeScriptの本</p>')).toBe(5)
  })
})
