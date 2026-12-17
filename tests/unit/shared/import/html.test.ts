import { type HTMLElement, parse } from 'node-html-parser'
import { describe, expect, it } from 'vitest'
import { checkChapterUpload, type Run } from '~/shared/import/blocks'
import {
  type HtmlItem,
  noteParagraphs,
  type PictureLookup,
  parseHtml,
  type WalkOptions,
  walkHtml,
} from '~/shared/import/html'
import { MATH_NODES_MAX, type MathChild } from '~/shared/import/math'
import { renderBlock, renderRuns } from '~/shared/import/render'

function sanitise(html: string): string {
  const items: HtmlItem[] = []
  walkHtml(parseHtml(html), items)
  return items
    .map((item) =>
      item.kind === 'heading'
        ? `<h${item.level}>${renderRuns(item.runs)}</h${item.level}>`
        : (renderBlock(item.block)?.html ?? ''),
    )
    .join('')
}

/** What `walkHtml` makes of `html`: its blocks, with each heading as `{ heading: <its title> }`. */
function blocks(html: string, options: WalkOptions = {}) {
  const items: HtmlItem[] = []
  walkHtml(parseHtml(html), items, options)
  return items.map((item) => (item.kind === 'block' ? item.block : { heading: item.title }))
}

describe('walkHtml: the reader subset survives', () => {
  it('keeps headings with their level and plain title', () => {
    const items: HtmlItem[] = []
    walkHtml(parseHtml('<h2>The <em>long</em>  road</h2>'), items)
    expect(items).toEqual([
      {
        kind: 'heading',
        level: 2,
        title: 'The long road',
        runs: [{ text: 'The ' }, { text: 'long', style: 'em' }, { text: ' road' }],
      },
    ])
  })

  it('keeps paragraphs with emphasis, code, sup and sub inline', () => {
    expect(
      sanitise(
        '<p><b>Bold</b> <i>it</i> <strong>s</strong> <em>e</em> <code>x()</code> H<sub>2</sub>O x<sup>2</sup></p>',
      ),
    ).toBe(
      '<p><strong>Bold</strong> <em>it</em> <strong>s</strong> <em>e</em> <code>x()</code> H<sub>2</sub>O x<sup>2</sup></p>',
    )
  })

  it('keeps quotes, lists (nested too), tables and code listings', () => {
    expect(sanitise('<blockquote><p>One</p><p>Two</p></blockquote>')).toBe(
      '<blockquote><p>One</p><p>Two</p></blockquote>',
    )
    expect(
      sanitise(
        '<blockquote><header><p>Hunsford,</p><p>15th October</p></header><p>Dear Sir,</p><footer><p>William Collins.</p></footer></blockquote>',
      ),
    ).toBe('<blockquote><p>Hunsford,</p><p>15th October</p><p>Dear Sir,</p><p>William Collins.</p></blockquote>')
    expect(sanitise('<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>')).toBe(
      '<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>',
    )
    expect(sanitise('<table><thead><tr><th>K</th></tr></thead><tbody><tr><td>V</td></tr></tbody></table>')).toContain(
      '<thead><tr><th>K</th></tr></thead><tbody><tr><td>V</td></tr></tbody>',
    )
    expect(sanitise('<pre>if (a &lt; b) {\n  go()\n}</pre>')).toContain('if (a &lt; b) {\n  go()\n}')
  })

  it('leaves out the empty spacer rows some Markdown tables have', () => {
    expect(sanitise('<table><tr><td> </td><td></td></tr><tr><td>V</td><td>W</td></tr></table>')).toBe(
      '<table><tbody><tr><td>V</td><td>W</td></tr></tbody></table>',
    )
  })

  it('walks into wrappers it does not know, in document order', () => {
    expect(sanitise('<section><div><p>One</p></div><article><p>Two</p></article></section>')).toBe(
      '<p>One</p><p>Two</p>',
    )
  })
})

describe('walkHtml: everything else is removed', () => {
  it('unwraps links and spans to their text, so no href survives', () => {
    expect(sanitise('<p>See <a href="https://example.com">the <span class="x">site</span></a>.</p>')).toBe(
      '<p>See the site.</p>',
    )
  })

  it.each([
    ['script', '<p>Before</p><script>window.__pwned = true</script><p>After</p>'],
    ['inline script', '<p>Before<script>window.__pwned = true</script> after</p>'],
    ['style', '<style>p { color: red }</style><p>Before<style>body{display:none}</style> after</p>'],
    ['img', '<p>Before<img src="x" onerror="window.__pwned = true"/> after</p>'],
    ['figure', '<figure><img src="x"/><figcaption>Caption</figcaption></figure><p>Before after</p>'],
    ['svg', '<p>Before<svg onload="window.__pwned = true"><text>Drawn</text></svg> after</p>'],
    ['iframe', '<p>Before<iframe src="https://evil.example">Fallback</iframe> after</p>'],
    ['block iframe', '<iframe src="https://evil.example"><p>Fallback</p></iframe><p>Before after</p>'],
    ['object', '<p>Before<object data="evil.swf"><param name="a" value="b"/>Fallback</object> after</p>'],
    ['embed', '<p>Before<embed src="evil.swf"/> after</p>'],
    ['noscript', '<p>Before<noscript><p>Enable scripts</p></noscript> after</p>'],
  ])('drops %s with its content', (_name, html) => {
    const out = sanitise(html)
    expect(out).not.toMatch(/pwned|Fallback|Caption|Drawn|Enable scripts|color|display|evil/)
    expect(out).not.toMatch(/<(script|style|img|figure|svg|iframe|object|embed|noscript|param)\b/)
    expect(out).toContain('Before')
  })

  it('never lets an event handler or a javascript: URL through', () => {
    const out = sanitise(
      '<p onclick="window.__pwned = true">Safe <a href="javascript:window.__pwned=true">link text</a> ' +
        '<em onmouseover="x()">em</em> <code onfocus="y()">c</code></p><blockquote onload="z()"><p>q</p></blockquote>',
    )
    expect(out).toBe('<p>Safe link text <em>em</em> <code>c</code></p><blockquote><p>q</p></blockquote>')
    expect(out).not.toMatch(/\son\w+=|javascript:/i)
  })

  it('keeps escaped markup as text, so it can never become an element', () => {
    expect(sanitise('<p>Safe &lt;b&gt;not bold&lt;/b&gt;.</p>')).toBe('<p>Safe &lt;b&gt;not bold&lt;/b&gt;.</p>')
    expect(sanitise('<p><code>&lt;script&gt;</code></p>')).toBe('<p><code>&lt;script&gt;</code></p>')
  })

  it('reads the hostile chapter of the import fixture as plain, safe text', () => {
    const hostile =
      '<script>window.__pwned = true</script><p><img src="x" onerror="window.__pwned = true"/>Safe ' +
      '<a href="javascript:window.__pwned=true">link text</a> &lt;b&gt;not bold&lt;/b&gt;.</p>'
    expect(sanitise(hostile)).toBe('<p>Safe link text &lt;b&gt;not bold&lt;/b&gt;.</p>')
  })

  it('drops comments, and blocks with no text', () => {
    expect(sanitise('<!-- secret --><p>  </p><p><em> </em></p><ul><li></li></ul><p>Kept</p>')).toBe('<p>Kept</p>')
  })
})

describe('walkHtml: whitespace', () => {
  it('collapses runs of whitespace and trims each block', () => {
    expect(sanitise('<p>\n   Many\t\t  spaces\n\n here   </p>')).toBe('<p>Many spaces here</p>')
  })

  it('trims leading and trailing line breaks but keeps inner ones', () => {
    expect(sanitise('<p><br/> one<br/>two <br/></p>')).toBe('<p>one<br>two</p>')
  })

  it('collapses whitespace in inline code, which is not a listing', () => {
    expect(sanitise('<p>Call <code>a(\n    b)</code></p>')).toBe('<p>Call <code>a( b)</code></p>')
  })

  it('keeps whitespace inside code listings', () => {
    expect(sanitise('<pre>  a\n    b</pre>')).toContain('  a\n    b')
  })
})

describe('walkHtml: pictures', () => {
  function lookup(sizes: Record<string, { width: number; height: number } | null> = {}) {
    const keys: string[] = []
    const svgs: string[] = []
    const number = (key: string) => {
      if (!keys.includes(key)) keys.push(key)
      return keys.indexOf(key) + 1
    }
    const pictures: PictureLookup = {
      file: (src) => number(src),
      svg: (text) => {
        svgs.push(text)
        return number(`svg:${text}`)
      },
      size: (n) => sizes[keys[n - 1] ?? ''] ?? (keys[n - 1]?.startsWith('svg:') ? null : { width: 600, height: 400 }),
    }
    return { pictures, keys, svgs }
  }

  it('reads an img and a figure with its caption', () => {
    const { pictures, keys } = lookup()
    expect(
      blocks(
        '<img src="a.png" alt=" A  map "/><figure><img src="../b.jpg"/><figcaption>The <i>bay</i></figcaption></figure>',
        { pictures },
      ),
    ).toEqual([
      { type: 'image', image: 1, alt: 'A map' },
      { type: 'image', image: 2, alt: '', caption: [{ text: 'The ' }, { text: 'bay', style: 'em' }] },
    ])
    expect(keys).toEqual(['a.png', '../b.jpg'])
  })

  it('reads an svg that frames one image by its href or xlink:href', () => {
    const { pictures, keys } = lookup()
    blocks(
      '<svg viewBox="0 0 10 10"><title>Plate 1</title><image href="p1.jpg"/></svg>' +
        '<div><svg><g><image xlink:href="p2.png" width="5"/></g></svg></div>',
      { pictures },
    )
    expect(keys).toEqual(['p1.jpg', 'p2.png'])
    expect(blocks('<svg aria-label="Plate"><image href="p1.jpg"/></svg>', { pictures })).toEqual([
      { type: 'image', image: 1, alt: 'Plate' },
    ])
  })

  it('serialises an inline diagram as an SVG document with its namespaces', () => {
    const { pictures, svgs } = lookup()
    expect(
      blocks('<svg viewBox="0 0 10 10"><title>Flow</title><path d="M0 0L9 9"/><use xlink:href="#a"/></svg>', {
        pictures,
      }),
    ).toEqual([{ type: 'image', image: 1, alt: 'Flow' }])
    expect(svgs[0]).toBe(
      '<svg xmlns:xlink="http://www.w3.org/1999/xlink" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
        '<title>Flow</title><path d="M0 0L9 9"></path><use xlink:href="#a"></use></svg>',
    )
    const own = lookup()
    blocks('<svg xmlns="http://www.w3.org/2000/svg"><text>a&nbsp;b</text></svg>', { pictures: own.pictures })
    expect(own.svgs[0]).toBe('<svg xmlns="http://www.w3.org/2000/svg"><text>a&#160;b</text></svg>')
  })

  it('lifts a wide picture out of its paragraph, keeps a small one as its alt text, and drops a spacer', () => {
    const { pictures } = lookup({
      'icon.png': { width: 24, height: 24 },
      'spacer.gif': { width: 12, height: 1 },
      'remote.png': null,
    })
    expect(
      blocks(
        '<p>Press <img src="icon.png" alt="the gear"/> then<img src="spacer.gif" alt="."/> look: ' +
          '<img src="wide.png" alt="Wide"/><img src="remote.png"/></p><p>Next.</p>',
        { pictures },
      ),
    ).toEqual([
      { type: 'paragraph', runs: [{ text: 'Press the gear then look:' }] },
      { type: 'image', image: 3, alt: 'Wide' },
      { type: 'image', image: 4, alt: '' },
      { type: 'paragraph', runs: [{ text: 'Next.' }] },
    ])
  })

  it('lifts pictures out of headings, lists and tables after their block', () => {
    const { pictures } = lookup()
    expect(blocks('<h2>Plates<img src="a.png"/></h2><ul><li>one <img src="b.png"/></li></ul>', { pictures })).toEqual([
      { heading: 'Plates' },
      { type: 'image', image: 1, alt: '' },
      expect.objectContaining({ type: 'list' }),
      { type: 'image', image: 2, alt: '' },
    ])
    const table = blocks('<table><tr><td><img src="c.png"/></td></tr><tr><td>v</td></tr></table>', { pictures })
    expect(table.at(-1)).toEqual({ type: 'image', image: 3, alt: '' })
  })

  it('lifts a figure written inside a paragraph, with its caption', () => {
    const { pictures } = lookup()
    expect(
      blocks('<p>Text <figure><img src="a.png" alt="A"/><figcaption>Cap</figcaption></figure> more</p>', { pictures }),
    ).toEqual([
      { type: 'paragraph', runs: [{ text: 'Text  more' }] },
      { type: 'image', image: 1, alt: 'A', caption: [{ text: 'Cap' }] },
    ])
  })

  it('keeps a picture in a caption as its alt text', () => {
    const { pictures } = lookup()
    expect(
      blocks(
        '<figure><p><img src="a.png"/></p><figcaption>See <img src="key.png" alt="the key"/></figcaption></figure>',
        { pictures },
      ),
    ).toEqual([{ type: 'image', image: 1, alt: '', caption: [{ text: 'See the key' }] }])
  })

  it('marks a listing its source names as one of Run code’s languages, and only those', () => {
    const items = (html: string) => blocks(html, {})
    expect(items('<pre><code class="language-js">let a = 1</code></pre>')).toEqual([
      { type: 'code', text: 'let a = 1', lang: 'javascript' },
    ])
    expect(items('<pre class="sourceCode python"><code>print(1)</code></pre>')).toEqual([
      { type: 'code', text: 'print(1)', lang: 'python' },
    ])
    expect(items('<pre data-code-language="sql">select 1</pre>')).toEqual([
      { type: 'code', text: 'select 1', lang: 'sql' },
    ])
    expect(items('<pre><code class="language-bash">ls</code></pre>')).toEqual([{ type: 'code', text: 'ls' }])
    expect(items('<pre>let a = 1</pre>')).toEqual([{ type: 'code', text: 'let a = 1' }])
    expect(items('<pre><code class="language-js">a</code><code class="language-js">b</code></pre>')).toEqual([
      { type: 'code', text: 'ab' },
    ])
    expect(sanitise('<pre><code class="language-ts">let a: number = 1</code></pre>')).toBe(
      '<pre data-lang="typescript">let a: number = 1</pre>',
    )
  })

  it('walks a figure without a picture as blocks, its caption a figure of its own', () => {
    const { pictures } = lookup()
    expect(blocks('<figure><pre>let a = 1</pre><figcaption>Listing 1</figcaption></figure>', { pictures })).toEqual([
      { type: 'code', text: 'let a = 1' },
      { type: 'image', image: 0, alt: '', caption: [{ text: 'Listing 1' }] },
    ])
    expect(blocks('<figure><figcaption> </figcaption></figure>', { pictures })).toEqual([])
  })

  it('makes a Markdown title the caption, when asked', () => {
    const { pictures } = lookup()
    const html = '<p><img src="flow.png" alt="Diagram" title="The flow"></p>'
    expect(blocks(html, { pictures, titleAsCaption: true })).toEqual([
      { type: 'image', image: 1, alt: 'Diagram', caption: [{ text: 'The flow' }] },
    ])
    expect(blocks(html, { pictures })).toEqual([{ type: 'image', image: 1, alt: 'Diagram' }])
  })

  it('drops an img without a src', () => {
    const { pictures, keys } = lookup()
    expect(blocks('<p>a<img alt="no src"/></p>', { pictures })).toEqual([{ type: 'paragraph', runs: [{ text: 'a' }] }])
    expect(keys).toEqual([])
  })

  it('reads a document without pictures exactly as it did without a lookup', () => {
    const html = '<h2>T</h2><p>a <em>b</em></p><ul><li>c</li></ul><table><tr><td>d</td></tr></table><pre>e</pre>'
    expect(blocks(html, { pictures: lookup().pictures })).toEqual(blocks(html, {}))
  })
})

describe('walkHtml: elements named like Object.prototype properties', () => {
  const runsOf = (html: string) => {
    const items: HtmlItem[] = []
    walkHtml(parseHtml(html), items)
    return items.flatMap((item) => (item.kind === 'block' && item.block.type === 'paragraph' ? item.block.runs : []))
  }

  it('keeps a <constructor> paragraph’s text, in order, like any unknown element', () => {
    const expected = runsOf('<p>plain <foo>odd</foo> text and <b>bold</b></p>')
    expect(expected).toEqual([{ text: 'plain odd text and ' }, { text: 'bold', style: 'strong' }])
    expect(runsOf('<p>plain <constructor>odd</constructor> text and <b>bold</b></p>')).toEqual(expected)
    for (const tag of ['toString', 'valueOf', 'hasOwnProperty', 'CONSTRUCTOR'])
      expect(runsOf(`<p>plain <${tag}>odd</${tag}> text and <b>bold</b></p>`)).toEqual(expected)
  })

  it('keeps a list item open across a closing </constructor>', () => {
    expect(sanitise('<ul><li>one <constructor>two</constructor> three</li><li>four</li></ul>')).toBe(
      '<ul><li>one two three</li><li>four</li></ul>',
    )
  })

  it('gives no run a style that isn’t a string', () => {
    const runs = runsOf('<p><constructor>odd</constructor> and <constructor><b>bold</b></constructor></p>')
    expect(runs).toEqual([{ text: 'odd and ' }, { text: 'bold', style: 'strong' }])
    for (const run of runs) if ('style' in run) expect(typeof run.style).toBe('string')
  })

  it('gives a <constructor> element no style even when the parser keeps its name', () => {
    const items: HtmlItem[] = []
    walkHtml(parse('<p>a <constructor>b</constructor></p>', { preserveTagNesting: true }), items)
    expect(items).toEqual([{ kind: 'block', block: { type: 'paragraph', runs: [{ text: 'a b' }] } }])
  })
})

describe('walkHtml: notes', () => {
  const body: Run[][] = [[{ text: 'The note.' }]]
  const notes = (known: Record<string, Run[][]>) => (href: string) => known[href] ?? null

  it('turns a reference to a note into a note run carrying the note, and leaves the note’s aside out', () => {
    const html =
      '<p>Said<a epub:type="noteref" href="#n1"><sup>1</sup></a>.</p>' +
      '<aside epub:type="footnote" id="n1"><p>The note.</p></aside><p>After.</p>'
    expect(blocks(html, { notes: notes({ '#n1': body }) })).toEqual([
      { type: 'paragraph', runs: [{ text: 'Said' }, { note: '1', body }, { text: '.' }] },
      { type: 'paragraph', runs: [{ text: 'After.' }] },
    ])
  })

  it('leaves out an aside with a note’s role, and a pull quote, but walks a sidebar aside as text', () => {
    const html =
      '<aside role="doc-footnote" id="n2"><p>Footnote.</p></aside>' +
      '<aside epub:type="pullquote"><p>Repeated.</p></aside><aside role="doc-pullquote"><p>Again.</p></aside>' +
      '<aside epub:type="sidebar"><h3>Aside</h3><p>Sidebar text.</p></aside><aside><p>Plain aside.</p></aside>'
    expect(blocks(html)).toEqual([
      { heading: 'Aside' },
      { type: 'paragraph', runs: [{ text: 'Sidebar text.' }] },
      { type: 'paragraph', runs: [{ text: 'Plain aside.' }] },
    ])
  })

  it('keeps a reference whose note is unknown as plain text', () => {
    expect(blocks('<p>Said<a epub:type="noteref" href="#gone">2</a>.</p>', { notes: notes({}) })).toEqual([
      { type: 'paragraph', runs: [{ text: 'Said2.' }] },
    ])
  })

  it('cuts a typed reference’s marker to 16 characters, and marks a reference with no text with *', () => {
    const runs = (html: string) => {
      const [block] = blocks(html, { notes: notes({ '#n': body }) })
      return block && 'runs' in block ? block.runs : []
    }
    expect(runs(`<p>a<a epub:type="noteref" href="#n">${'x'.repeat(20)}</a></p>`)).toContainEqual({
      note: 'x'.repeat(16),
      body,
    })
    expect(runs('<p>a<a href="#n"><img src="star.png"/></a></p>')).toContainEqual({ note: '*', body })
  })
})

describe('noteParagraphs', () => {
  const paragraphs = (html: string) => noteParagraphs(parseHtml(html).firstChild as HTMLElement)

  it('reads a note’s paragraphs, or the note as one paragraph when it has none', () => {
    expect(paragraphs('<aside><p>One <em>a</em>.</p><p> Two </p><p> </p></aside>')).toEqual([
      [{ text: 'One ' }, { text: 'a', style: 'em' }, { text: '.' }],
      [{ text: 'Two' }],
    ])
    expect(paragraphs('<li>Just <b>this</b></li>')).toEqual([[{ text: 'Just ' }, { text: 'this', style: 'strong' }]])
  })

  it('reads no pictures, and keeps a reference inside a note as its text', () => {
    expect(
      paragraphs('<div><p>See<a epub:type="noteref" href="#n9">9</a> <img src="x.png" alt="pic"/></p></div>'),
    ).toEqual([[{ text: 'See9' }]])
  })
})

describe('walkHtml: maths', () => {
  const half: MathChild[] = [
    {
      tag: 'mfrac',
      children: [
        { tag: 'mn', children: ['1'] },
        { tag: 'mn', children: ['2'] },
      ],
    },
  ]

  it('keeps an inline formula in its sentence, with the words either side', () => {
    expect(blocks('<p>Take <math><mfrac><mn>1</mn><mn>2</mn></mfrac></math> of it.</p>')).toEqual([
      { type: 'paragraph', runs: [{ text: 'Take ' }, { math: half }, { text: ' of it.' }] },
    ])
  })

  it('makes a formula outside a paragraph a paragraph of its own, shown as a block', () => {
    expect(
      blocks('<div><p>Before.</p><math display="block"><mfrac><mn>1</mn><mn>2</mn></mfrac></math><p>After.</p></div>'),
    ).toEqual([
      { type: 'paragraph', runs: [{ text: 'Before.' }] },
      { type: 'paragraph', runs: [{ math: half, display: true }] },
      { type: 'paragraph', runs: [{ text: 'After.' }] },
    ])
  })

  it('reads a prefixed formula, and keeps the book’s alt text', () => {
    expect(
      blocks('<p>So <m:math alttext="one half"><m:mfrac><m:mn>1</m:mn><m:mn>2</m:mn></m:mfrac></m:math>.</p>'),
    ).toEqual([{ type: 'paragraph', runs: [{ text: 'So ' }, { math: half, alt: 'one half' }, { text: '.' }] }])
  })

  it('drops annotations, taking a TeX one as the formula’s TeX', () => {
    expect(
      blocks(
        '<p><math><semantics><mfrac><mn>1</mn><mn>2</mn></mfrac><annotation encoding="application/x-tex">\\frac{1}{2}</annotation><annotation encoding="text/plain">half</annotation></semantics></math></p>',
      ),
    ).toEqual([{ type: 'paragraph', runs: [{ math: half, tex: '\\frac{1}{2}' }] }])
  })

  it('keeps a formula over the caps as its alt text, or its text', () => {
    const big = `<mrow>${'<mi>x</mi>'.repeat(MATH_NODES_MAX)}</mrow>`
    expect(blocks(`<p>A <math alttext="many x">${big}</math></p>`)).toEqual([
      { type: 'paragraph', runs: [{ text: 'A many x' }] },
    ])
    expect(blocks(`<p>A <math>${big}</math></p>`)).toEqual([
      { type: 'paragraph', runs: [{ text: `A ${'x'.repeat(MATH_NODES_MAX)}` }] },
    ])
  })
})

describe('walkHtml: heading titles', () => {
  const titles = (html: string, options: WalkOptions = {}) => {
    const items: HtmlItem[] = []
    walkHtml(parseHtml(html), items, options)
    return items.flatMap((item) => (item.kind === 'heading' ? [item.title] : []))
  }

  it('names a formula in a title by its TeX, else its alt text, else its text, and leaves its annotations out', () => {
    expect(
      titles(
        '<h2>The <math><semantics><msup><mi>x</mi><mn>2</mn></msup><annotation encoding="application/x-tex">x^2</annotation></semantics></math> rule</h2>' +
          '<h2>The <math alttext="x squared"><msup><mi>x</mi><mn>2</mn></msup></math> rule</h2>' +
          '<h2>The <math><msup><mi>x</mi><mn>2</mn></msup></math> rule</h2>',
      ),
    ).toEqual(['The $x^2$ rule', 'The x squared rule', 'The x2 rule'])
  })

  it('leaves a note’s marker out of a title', () => {
    const notes = (href: string) => (href === '#n1' ? [[{ text: 'Note.' }]] : null)
    expect(titles('<h2>On it and<a epub:type="noteref" href="#n1">12</a></h2>', { notes })).toEqual(['On it and'])
  })
})

describe('walkHtml: links to notes', () => {
  const runs = (html: string) => {
    const items: HtmlItem[] = []
    walkHtml(parseHtml(html), items, { notes: (href) => (href === '#n' ? [[{ text: 'Note.' }]] : null) })
    const [item] = items
    return item?.kind === 'block' && item.block.type === 'paragraph' ? item.block.runs : []
  }

  it('keeps the words of a long link to a note, and marks the note after them', () => {
    expect(runs('<p>As <a href="#n">the first footnote explains</a>, yes.</p>')).toEqual([
      { text: 'As the first footnote explains' },
      { note: '*', body: [[{ text: 'Note.' }]] },
      { text: ', yes.' },
    ])
  })

  it('cleans a marker as the server does, falling back to *', () => {
    expect(runs('<p>Said<a href="#n">‮</a>.</p>')).toContainEqual({ note: '*', body: [[{ text: 'Note.' }]] })
  })
})

describe('walkHtml: furigana', () => {
  const runs = (html: string, options: WalkOptions = {}) => {
    const block = blocks(`<p>${html}</p>`, options)[0]
    return block && 'type' in block && block.type === 'paragraph' ? block.runs : null
  }

  it('keeps a reading beside the text it reads, one run for each base and its <rt>', () => {
    expect(runs('私は<ruby>漢字<rt>かんじ</rt></ruby>を<ruby>東<rt>とう</rt>京<rt>きょう</rt></ruby>で')).toEqual([
      { text: '私は' },
      { text: '漢字', ruby: 'かんじ' },
      { text: 'を' },
      { text: '東', ruby: 'とう' },
      { text: '京', ruby: 'きょう' },
      { text: 'で' },
    ])
  })

  it('pairs several <rb> with the several <rt> after them, in order', () => {
    expect(runs('<ruby><rb>東</rb><rb>京</rb><rb>都</rb><rt>とう</rt><rt>きょう</rt></ruby>')).toEqual([
      { text: '東', ruby: 'とう' },
      { text: '京', ruby: 'きょう' },
      { text: '都' },
    ])
  })

  it('leaves out the brackets of <rp>, a second line of readings, and the space between a ruby’s parts', () => {
    expect(
      runs(`<ruby>
        <rb>漢字</rb> <rp>（</rp>
        <rt> かん
          じ </rt><rp>）</rp><rtc><rt>kanji</rt></rtc>
      </ruby>`),
    ).toEqual([{ text: '漢字', ruby: 'かん じ' }])
  })

  it('keeps base text with no reading, or an empty one, as plain text', () => {
    expect(runs('<ruby>一<rt>いち</rt>と二</ruby>、<ruby>三<rt> </rt></ruby>')).toEqual([
      { text: '一', ruby: 'いち' },
      { text: 'と二、三' },
    ])
  })

  it('gives a long paragraph with a reading on every word as many runs as the server takes', () => {
    const words = 10_000
    const long = runs('<ruby>漢<rt>かん</rt></ruby>の<br/>'.repeat(words))
    expect(long).toHaveLength(words * 3 - 1)
    const block = { type: 'paragraph', runs: long }
    expect(checkChapterUpload({ title: 'x', blocks: [block] }).blocks).toEqual([block])
  })

  it('reads parts whose end tags are left out, as HTML allows', () => {
    const pairs = [{ text: '漢', ruby: 'かん' }, { text: '字', ruby: 'じ' }, { text: 'の本' }]
    for (const html of [
      '<ruby>漢<rt>かん<rb>字<rt>じ</ruby>の本',
      '<ruby><rb>漢<rb>字<rt>かん<rt>じ</ruby>の本',
      '<ruby>漢<rp>(<rt>かん<rp>)</rp>字<rp>(<rt>じ<rp>)</ruby>の本',
      '<RUBY>漢<RT>かん</RT>字<RT>じ</RUBY>の本',
    ])
      expect(runs(html), html).toEqual(pairs)
    expect(blocks('<p><ruby>漢<rt>かん</ruby></p><p>次。</p>')).toHaveLength(2)
  })

  it('drops a reading with no base, and <rt> and <rp> outside a ruby', () => {
    expect(runs('前<rp>(</rp><rt>まえ</rt><rp>)</rp>後<ruby><rt>あと</rt></ruby>')).toEqual([{ text: '前後' }])
  })

  it('keeps a style on either side of the ruby, and drops one only part of the base has', () => {
    expect(runs('<b><ruby>漢<rt>かん</rt></ruby></b><ruby><em>字</em><rt>じ</rt></ruby>')).toEqual([
      { text: '漢', ruby: 'かん', style: 'strong' },
      { text: '字', ruby: 'じ', style: 'em' },
    ])
    expect(runs('<ruby><em>漢</em>字<rt>かんじ</rt></ruby>')).toEqual([{ text: '漢字', ruby: 'かんじ' }])
  })

  it('keeps a link on either side of the ruby', () => {
    const links = () => 'two.xhtml'
    const linked = [{ text: '漢', ruby: 'かん', link: 'two.xhtml' }]
    expect(runs('<a href="two"><ruby>漢<rt>かん</rt></ruby></a>', { links })).toEqual(linked)
    expect(runs('<ruby><a href="two">漢</a><rt>かん</rt></ruby>', { links })).toEqual(linked)
  })

  it('keeps a base that holds a note, a break, a formula or code as it is, without the reading', () => {
    const notes = () => [[{ text: 'Note.' }]]
    expect(runs('<ruby>漢<a href="#n">1</a><rt>かん</rt></ruby>', { notes })).toEqual([
      { text: '漢' },
      { note: '1', body: [[{ text: 'Note.' }]] },
    ])
    expect(runs('<ruby>漢<br/>字<rt>かんじ</rt></ruby>')).toEqual([{ text: '漢' }, { br: true }, { text: '字' }])
    expect(runs('<ruby><math><mi>x</mi></math><rt>エックス</rt></ruby>')).toEqual([
      { math: [{ tag: 'mi', children: ['x'] }] },
    ])
    expect(runs('<ruby><code>x</code><rt>エックス</rt></ruby>')).toEqual([{ text: 'x', style: 'code' }])
  })

  it('drops a reading longer than the server takes, and cleans one as the server does', () => {
    expect(runs(`<ruby>漢<rt>${'か'.repeat(101)}</rt></ruby>`)).toEqual([{ text: '漢' }])
    expect(runs(`<ruby>漢<rt>${'か'.repeat(100)}\u0007</rt></ruby>`)).toEqual([{ text: '漢', ruby: 'か'.repeat(100) }])
  })

  it('leaves readings out of code, listings, note markers and titles', () => {
    const word = '<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>'
    expect(runs(`<code>${word}</code>`)).toEqual([{ text: '漢字', style: 'code' }])
    expect(blocks(`<pre>${word}</pre>`)).toEqual([{ type: 'code', text: '漢字' }])
    expect(blocks(`<h2>${word}の本</h2>`)).toEqual([{ heading: '漢字の本' }])
    const notes = () => [[{ text: 'Note.' }]]
    expect(runs(`<a href="#n">${word}</a>`, { notes })).toEqual([{ note: '漢字', body: [[{ text: 'Note.' }]] }])
  })
})
