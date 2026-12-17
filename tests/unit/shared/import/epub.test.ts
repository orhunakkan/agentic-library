import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkBlock, NOTE_PARAGRAPHS_MAX, NOTE_TEXT_MAX, type Run } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import { capped, chapterNumber, readEpub } from '~/shared/import/epub'
import { renderBlocks } from '~/shared/import/render'
import { makeEpub, words } from '../../../fixtures/zip'

const body = (title: string, n = 320) => `<h2>${title}</h2><p>${words(n)}</p>`

describe('readEpub', () => {
  it('reads metadata and detects the chapter level across spine files', async () => {
    const epub = makeEpub({
      title: 'Spined',
      author: 'Grace Hopper',
      language: 'en-GB',
      files: [
        { name: 'front.xhtml', body: '<h1>Spined</h1><p>Front matter, dropped.</p>' },
        { name: 'one.xhtml', body: body('One') + body('Two') },
        { name: 'two.xhtml', body: body('Three') },
      ],
    })
    const book = await readEpub(epub)
    expect(book).toMatchObject({ title: 'Spined', author: 'Grace Hopper', language: 'en-GB', chapterLevel: 2 })
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
  })

  it('lists the spine’s files in order, and in each chapter the spine files that start in it', async () => {
    const epub = makeEpub({
      files: [
        { name: 'front.xhtml', body: '<h1>Spined</h1><p>Front matter, dropped.</p>' },
        { name: 'one.xhtml', body: body('One') + body('Two') },
        { name: 'two.xhtml', body: body('Three') },
      ],
    })
    const book = await readEpub(epub)
    expect(book.spine).toEqual(['OEBPS/front.xhtml', 'OEBPS/one.xhtml', 'OEBPS/two.xhtml'])
    expect(book.chapters.map((c) => [c.title, c.anchors])).toEqual([
      ['One', ['OEBPS/front.xhtml', 'OEBPS/one.xhtml']],
      ['Two', undefined],
      ['Three', ['OEBPS/two.xhtml']],
    ])
  })

  it('gives a spine file that starts mid-chapter to the chapter its first text is in, as split EPUBs do', async () => {
    const epub = makeEpub({
      files: [
        { name: 'one.xhtml', body: body('One') },
        { name: 'one_split.xhtml', body: `<p>${words(200)}</p><h3>Aside</h3><p>${words(50)}</p>${body('Two')}` },
        { name: 'part.xhtml', body: `<h1>Part Two</h1>${body('Three')}` },
        { name: 'four.xhtml', body: `<h3>Opening</h3><p>${words(50)}</p>${body('Four')}` },
      ],
    })
    const book = await readEpub(epub)
    expect(book.chapters.map((c) => [c.title, c.anchors])).toEqual([
      ['One', ['OEBPS/one.xhtml', 'OEBPS/one_split.xhtml']],
      ['Two', undefined],
      ['Three', ['OEBPS/part.xhtml', 'OEBPS/four.xhtml']],
      ['Four', undefined],
    ])
  })

  it('gives every spine file to the one chapter of a book with no chapter headings', async () => {
    const epub = makeEpub({
      files: [
        { name: 'a.xhtml', body: `<p>${words(40)}</p>` },
        { name: 'b.xhtml', body: `<p>${words(40)}</p>` },
      ],
    })
    const book = await readEpub(epub)
    expect(book.chapters.map((c) => c.anchors)).toEqual([['OEBPS/a.xhtml', 'OEBPS/b.xhtml']])
  })

  it('reads the spine’s page progression: rtl and ltr, and null for default or none', async () => {
    const files = [{ name: 'a.xhtml', body: body('One') }]
    const progression = async (pageProgression?: string) =>
      (await readEpub(makeEpub({ files, pageProgression }))).pageProgression
    expect(await progression('rtl')).toBe('rtl')
    expect(await progression('ltr')).toBe('ltr')
    expect(await progression('default')).toBeNull()
    expect(await progression('sideways')).toBeNull()
    expect(await progression()).toBeNull()
  })

  it('takes the progression from primary-writing-mode when the spine gives none, as Kindle-made EPUBs do', async () => {
    const files = [{ name: 'one.xhtml', body: body('One') }]
    const progression = async (mode: string, pageProgression?: string, language?: string) => {
      const meta = `<meta name="primary-writing-mode" content="${mode}"/>`
      return (await readEpub(makeEpub({ files, pageProgression, meta, language }))).pageProgression
    }
    expect(await progression('vertical-rl')).toBe('rtl')
    expect(await progression('horizontal-rl', 'default')).toBe('rtl')
    expect(await progression('horizontal-lr')).toBe('ltr')
    expect(await progression('vertical')).toBeNull()
    expect(await progression('vertical-rl', 'ltr')).toBe('ltr')
    expect(await progression('vertical-rl', undefined, 'ja')).toBe('rtl')
    /** It names horizontal lines, so it must not set a Japanese book vertically, as a right-to-left one is. */
    expect(await progression('horizontal-rl', undefined, 'ja')).toBeNull()
  })

  it('splits at a named heading level and skips chapters by title', async () => {
    const epub = makeEpub({
      files: [{ name: 'all.xhtml', body: `${body('Keep', 5)}${body('Support the Project', 5)}<h3>Sub</h3><p>x</p>` }],
    })
    const book = await readEpub(epub, { chapterHeading: 'h2', skipChapters: ['Support the Project'] })
    expect(book.chapters.map((c) => c.title)).toEqual(['Keep'])
  })

  it('keeps the old whitespace rules for lists, code in lists and empty elements', async () => {
    const epub = makeEpub({
      files: [
        {
          name: 'a.xhtml',
          body: [
            '<h2>Rules</h2>',
            '<ul>\n<li>\n<p>first</p>\n<p>second</p>\n</li><li>run <pre>let  x\n= 1</pre></li><li><strong> </strong>tail<br/></li></ul>',
            '<p>  <a href="#x">linked</a> <span>and</span> <i>slanted</i> <b></b> </p>',
            '<blockquote>bare quote</blockquote>',
            '<table><tbody><tr><td> </td></tr><tr><td>cell <code>c</code></td></tr></tbody></table>',
            '<figure><img src="a.png"/><figcaption>kept caption</figcaption></figure>',
          ].join(''),
        },
      ],
    })
    const [chapter] = (await readEpub(epub, { chapterHeading: 'h2' })).chapters
    expect(renderBlocks(chapter?.blocks ?? []).map((b) => b.html)).toEqual([
      '<ul><li>first  second</li><li>run <br><code>let x = 1</code></li><li>tail</li></ul>',
      '<p>linked and <em>slanted</em></p>',
      '<blockquote><p>bare quote</p></blockquote>',
      '<table><tbody><tr><td>cell <code>c</code></td></tr></tbody></table>',
      '<figure><figcaption>kept caption</figcaption></figure>',
    ])
  })

  it('numbers chapters headed by a bare numeral, Roman or Arabic, and keeps real titles', async () => {
    const epub = makeEpub({
      files: [
        { name: 'a.xhtml', body: body('I') + body('IV.') + body('XLIX') },
        { name: 'b.xhtml', body: body('12') + body('A Real Title') + body('DID') + body('Imprint') },
      ],
    })
    const numbered = await readEpub(epub, { numberedChapters: true, skipChapters: ['Imprint'] })
    expect(numbered.chapters.map((c) => c.title)).toEqual([
      'Chapter 1',
      'Chapter 4',
      'Chapter 49',
      'Chapter 12',
      'A Real Title',
      'DID',
    ])
    expect((await readEpub(epub)).chapters.map((c) => c.title)).toEqual([
      'I',
      'IV.',
      'XLIX',
      '12',
      'A Real Title',
      'DID',
      'Imprint',
    ])
  })

  it('reads a numeral as a number only when it is one', () => {
    expect(chapterNumber('LXI')).toBe(61)
    expect(chapterNumber(' MCMXC ')).toBe(1990)
    expect(chapterNumber('7')).toBe(7)
    for (const title of ['', '0', 'IIII', 'iv', 'VX', 'Mix', 'Chapter 3', '12a'])
      expect(chapterNumber(title)).toBeNull()
  })

  it('names the file when the EPUB has no title, and refuses a broken one', async () => {
    const epub = makeEpub({ title: '', files: [{ name: 'a.xhtml', body: '<p>Only text.</p>' }] })
    const book = await readEpub(epub, { fileName: 'untitled_draft.epub' })
    expect(book.title).toBe('untitled draft')
    expect(book.chapters).toHaveLength(1)
    await expect(readEpub(new Uint8Array(100))).rejects.toThrow(/not a ZIP/)
  })
})

const image = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/images/${name}`, import.meta.url)))
const chapters = [{ name: 'a.xhtml', body: body('One') }]

describe('readEpub: the cover', () => {
  it('takes the EPUB 3 cover-image item', async () => {
    const book = await readEpub(
      makeEpub({ files: chapters, cover: { name: 'images/cover.jpg', data: image('cover.jpg') } }),
    )
    expect(book.cover).toMatchObject({ from: 'epub', info: { type: 'image/jpeg', width: 400, height: 600 } })
    expect(book.cover?.bytes).toEqual(image('cover.jpg'))
  })

  it('takes the EPUB 2 meta name="cover" item', async () => {
    const book = await readEpub(
      makeEpub({ files: chapters, legacyCover: { name: 'wide.png', data: image('wide.png'), mediaType: 'image/png' } }),
    )
    expect(book.cover?.info).toEqual({ type: 'image/png', width: 900, height: 600 })
  })

  it('prefers the EPUB 3 item when both are there', async () => {
    const book = await readEpub(
      makeEpub({
        files: chapters,
        cover: { name: 'new.jpg', data: image('cover.jpg') },
        legacyCover: { name: 'old.png', data: image('wide.png'), mediaType: 'image/png' },
      }),
    )
    expect(book.cover?.info.type).toBe('image/jpeg')
  })

  it('gives no cover, without throwing, for none, a missing file or an SVG', async () => {
    expect((await readEpub(makeEpub({ files: chapters }))).cover).toBeNull()
    expect((await readEpub(makeEpub({ files: chapters, coverPath: 'gone.jpg' }))).cover).toBeNull()
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900"/></svg>'
    const book = await readEpub(
      makeEpub({ files: chapters, cover: { name: 'cover.svg', data: svg, mediaType: 'image/svg+xml' } }),
    )
    expect(book.cover).toBeNull()
    expect(book.chapters).toHaveLength(1)
  })
})

describe('readEpub: the details', () => {
  it('reads an HTML description, an ISBN after a URL identifier, the publisher and the year', async () => {
    const book = await readEpub(
      makeEpub({
        files: chapters,
        description: '<p><i>A</i> novel &amp; more.</p><p>Second.</p>',
        identifiers: ['https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice'],
        isbn: '978-0-14-143951-8',
        publisher: 'Penguin Classics',
        date: '2003-04-29',
      }),
    )
    expect(book.details).toEqual({
      description: 'A novel & more.\n\nSecond.',
      isbn: '9780141439518',
      publisher: 'Penguin Classics',
      publishedYear: 2003,
      series: null,
      seriesNumber: null,
    })
  })

  const collection = (id: string, name: string, type?: string, position?: string) =>
    `<meta property="belongs-to-collection" id="${id}">${name}</meta>` +
    (type ? `<meta refines="#${id}" property="collection-type">${type}</meta>` : '') +
    (position ? `<meta refines="#${id}" property="group-position">${position}</meta>` : '')
  const calibre = (name: string, index?: string) =>
    `<meta name="calibre:series" content="${name}"/>` +
    (index ? `<meta name="calibre:series_index" content="${index}"/>` : '')
  const seriesOf = async (meta: string) => {
    const { series, seriesNumber } = (await readEpub(makeEpub({ files: chapters, meta }))).details
    return { series, seriesNumber }
  }

  it('reads an EPUB 3 series and the book’s position in it', async () => {
    expect(await seriesOf(collection('c01', 'The Expanse', 'series', '2'))).toEqual({
      series: 'The Expanse',
      seriesNumber: 2,
    })
  })

  it('takes an EPUB 3 collection with no type as a series, and skips one typed set', async () => {
    expect(await seriesOf(collection('c01', 'The Expanse', undefined, '1.5'))).toEqual({
      series: 'The Expanse',
      seriesNumber: 1.5,
    })
    expect(await seriesOf(collection('c01', 'Penguin Classics', 'set', '7'))).toEqual({
      series: null,
      seriesNumber: null,
    })
    expect(
      await seriesOf(collection('c01', 'Penguin Classics', 'set', '7') + collection('c02', 'Earthsea', 'series', '3')),
    ).toEqual({ series: 'Earthsea', seriesNumber: 3 })
  })

  it('reads Calibre’s series tags, with an index of 2.0 as 2', async () => {
    expect(await seriesOf(calibre('The Expanse', '2.0'))).toEqual({ series: 'The Expanse', seriesNumber: 2 })
  })

  it('takes EPUB 3’s collection over Calibre’s tags when both are there', async () => {
    expect(await seriesOf(calibre('Calibre Name', '9') + collection('c01', 'The Expanse', 'series', '2'))).toEqual({
      series: 'The Expanse',
      seriesNumber: 2,
    })
    expect(await seriesOf(collection('c01', 'A Set', 'set') + calibre('The Expanse', '4'))).toEqual({
      series: 'The Expanse',
      seriesNumber: 4,
    })
  })

  it('reads a series with no number, or a number that isn’t one, as the series alone', async () => {
    expect(await seriesOf(collection('c01', 'The Expanse', 'series'))).toEqual({
      series: 'The Expanse',
      seriesNumber: null,
    })
    expect(await seriesOf(calibre('The Expanse', 'Book three'))).toEqual({ series: 'The Expanse', seriesNumber: null })
  })

  it('cleans the name: entities decoded, control characters dropped, spaces collapsed, cut to 200', async () => {
    expect(await seriesOf(collection('c01', ' Tom &amp; Jerry\u0007\n  Tales ', 'series'))).toEqual({
      series: 'Tom & Jerry Tales',
      seriesNumber: null,
    })
    const long = (await seriesOf(calibre('x'.repeat(250)))).series
    expect(long).toHaveLength(200)
    expect(await seriesOf(calibre('   ', '2'))).toEqual({ series: null, seriesNumber: null })
  })

  it('leaves out a URL identifier and gives empty details when the OPF has none', async () => {
    const book = await readEpub(makeEpub({ files: chapters, identifiers: ['urn:uuid:1234', 'https://example.com'] }))
    expect(book.details).toEqual(NO_DETAILS)
  })
})

describe('readEpub: pictures', () => {
  const png = image('wide.png')

  it('resolves pictures against the chapter file, and names the ones it can’t read', async () => {
    const epub = makeEpub({
      files: [
        {
          name: 'text/one.xhtml',
          body:
            `<h2>One</h2><p>${words(120)}</p><figure><img src="../images/map.png" alt="Map"/><figcaption>The bay</figcaption></figure>` +
            '<p><img src="../images/a%20b.png"/></p><img src="https://example.com/x.png"/><img src="gone.png"/>',
        },
        { name: 'text/two.xhtml', body: `<h2>Two</h2><p>${words(120)}</p><img src="../images/map.png"/>` },
        { name: 'three.xhtml', body: `<h2>Three</h2><p>${words(120)}</p><img src="./images/map.png"/>` },
      ],
      assets: [
        { name: 'images/map.png', data: png },
        { name: 'images/a b.png', data: png },
      ],
    })
    const book = await readEpub(epub)
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
    const images = (i: number) => book.chapters[i]?.blocks.filter((b) => b.type === 'image')
    expect(images(0)).toEqual([
      { type: 'image', image: 1, alt: 'Map', caption: [{ text: 'The bay' }] },
      { type: 'image', image: 2, alt: '' },
      { type: 'image', image: 3, alt: '' },
      { type: 'image', image: 4, alt: '' },
    ])
    expect(images(1)).toEqual([{ type: 'image', image: 1, alt: '' }])
    expect(images(2)).toEqual([{ type: 'image', image: 1, alt: '' }])
    expect(book.pictures.map((p) => [p.key, 'problem' in p ? p.problem : p.type])).toEqual([
      ['OEBPS/images/map.png', 'image/png'],
      ['OEBPS/images/a b.png', 'image/png'],
      ['https://example.com/x.png', 'remote'],
      ['OEBPS/text/gone.png', 'missing'],
    ])
  })

  it('has no pictures, and the same chapters, when the text has none', async () => {
    const book = await readEpub(
      makeEpub({ files: [{ name: 'a.xhtml', body: body('One') + body('Two') + body('Three') }] }),
    )
    expect(book.pictures).toEqual([])
    expect(book.chapters.every((c) => c.blocks.every((b) => b.type === 'paragraph'))).toBe(true)
  })
})

describe('readEpub: notes', () => {
  const runsOf = (book: Awaited<ReturnType<typeof readEpub>>) =>
    book.chapters.flatMap((c) => c.blocks).flatMap((b) => (b.type === 'paragraph' ? [b.runs] : []))
  const noteRuns = (book: Awaited<ReturnType<typeof readEpub>>) =>
    runsOf(book)
      .flat()
      .filter((r) => 'note' in r)

  it('keeps a footnote in an aside of the same file with its reference, and out of the text', async () => {
    const book = await readEpub(
      makeEpub({
        files: [
          {
            name: 'one.xhtml',
            body:
              '<h2>One</h2><p>Said<a id="r1" epub:type="noteref" href="#n1">1</a> once.</p>' +
              '<aside epub:type="footnote" id="n1"><p><a href="#r1">1.</a> A <em>footnote</em>.</p><p>More.</p></aside>',
          },
        ],
      }),
    )
    expect(runsOf(book)).toEqual([
      [
        { text: 'Said' },
        { note: '1', body: [[{ text: 'A ' }, { text: 'footnote', style: 'em' }, { text: '.' }], [{ text: 'More.' }]] },
        { text: ' once.' },
      ],
    ])
  })

  it('opens an endnote in another file from its reference, and keeps the Notes chapter as text without back links', async () => {
    const book = await readEpub(
      makeEpub({
        files: [
          {
            name: 'text/one.xhtml',
            body: `<h2>One</h2><p>Said<a href="../notes/notes.xhtml#en1">1</a>.</p><p>${words(200)}</p>`,
          },
          { name: 'text/two.xhtml', body: `<h2>Two</h2><p>${words(200)}</p>` },
          {
            name: 'notes/notes.xhtml',
            body:
              '<h2>Notes</h2><section epub:type="endnotes"><ol>' +
              '<li id="en1"><p>The endnote. <a epub:type="backlink" href="../text/one.xhtml#r1">↩</a></p></li>' +
              `</ol></section><p>${words(200)}</p>`,
          },
        ],
      }),
    )
    expect(noteRuns(book)).toEqual([{ note: '1', body: [[{ text: 'The endnote.' }]] }])
    const notes = book.chapters.find((c) => c.title === 'Notes')
    expect(notes?.blocks[0]).toEqual({ type: 'list', ordered: true, items: [{ runs: [{ text: 'The endnote.' }] }] })
  })

  it('takes a reference marked only by role="doc-noteref", and its note by role', async () => {
    const book = await readEpub(
      makeEpub({
        files: [
          {
            name: 'one.xhtml',
            body: '<p>Said<a role="doc-noteref" href="#n1">*</a>.</p><div role="doc-footnote" id="n1">Starred.</div>',
          },
        ],
      }),
    )
    expect(noteRuns(book)).toEqual([{ note: '*', body: [[{ text: 'Starred.' }]] }])
  })

  it('reads the note a noteref names even when the note itself is untyped', async () => {
    const book = await readEpub(
      makeEpub({
        files: [
          {
            name: 'one.xhtml',
            body:
              '<p>Said<sup id="r1"><a epub:type="noteref" href="#n1">1</a></sup>.</p>' +
              '<p class="note"><a id="n1" href="#r1">1</a> Untyped note.</p>',
          },
        ],
      }),
    )
    expect(noteRuns(book)).toEqual([{ note: '1', body: [[{ text: 'Untyped note.' }]] }])
  })

  it('drops back links by role, and by pointing at the reference', async () => {
    const book = await readEpub(
      makeEpub({
        files: [
          {
            name: 'one.xhtml',
            body:
              '<p>A<a id="ra" href="#na">a</a> b<a id="rb" href="#nb">b</a>.</p>' +
              '<aside epub:type="footnote" id="na"><p>First <a role="doc-backlink" href="#somewhere">back</a></p></aside>' +
              '<aside epub:type="footnote" id="nb"><p>Second <a href="one.xhtml#rb">back</a></p></aside>',
          },
        ],
      }),
    )
    expect(noteRuns(book)).toEqual([
      { note: 'a', body: [[{ text: 'First' }]] },
      { note: 'b', body: [[{ text: 'Second' }]] },
    ])
  })

  it('keeps a reference to an unknown id as plain text', async () => {
    const book = await readEpub(
      makeEpub({ files: [{ name: 'one.xhtml', body: '<p>Said<a epub:type="noteref" href="#gone">3</a>.</p>' }] }),
    )
    expect(runsOf(book)).toEqual([[{ text: 'Said3.' }]])
  })

  it('drops the reading of a run it cuts in a long note, and keeps the others', () => {
    const long: Run[] = [{ text: 'x'.repeat(9_998) }, { text: '漢', ruby: 'かん' }, { text: '漢字', ruby: 'かんじ' }]
    expect(capped([long])[0]?.slice(1)).toEqual([{ text: '漢', ruby: 'かん' }, { text: '漢' }])
  })

  it('cuts a note over the caps at import, rather than fail the upload', async () => {
    const paragraphs = Array.from({ length: NOTE_PARAGRAPHS_MAX + 5 }, (_, i) => `<p>${i} ${'x'.repeat(1000)}</p>`)
    const book = await readEpub(
      makeEpub({
        files: [
          {
            name: 'one.xhtml',
            body: `<p>Said<a href="#n1">1</a>.</p><aside epub:type="endnote" id="n1">${paragraphs.join('')}</aside>`,
          },
        ],
      }),
    )
    const [note] = noteRuns(book)
    const body = note && 'body' in note ? note.body : []
    const length = body.flat().reduce((n, r) => n + ('text' in r ? r.text.length : 0), 0)
    expect(body.length).toBeLessThanOrEqual(NOTE_PARAGRAPHS_MAX)
    expect(length).toBe(NOTE_TEXT_MAX)
    expect(() => checkBlock({ type: 'paragraph', runs: [note] })).not.toThrow()
  })
})

describe('readEpub: maths', () => {
  it('keeps MathML equations in place, inline and as blocks', async () => {
    const book = await readEpub(
      makeEpub({
        files: [
          {
            name: 'one.xhtml',
            body:
              '<p>Let <math xmlns="http://www.w3.org/1998/Math/MathML" alttext="x squared"><msup><mi>x</mi><mn>2</mn></msup></math> be.</p>' +
              '<math display="block"><semantics><mrow><mi>y</mi></mrow><annotation-xml encoding="MathML-Content"><ci>y</ci></annotation-xml></semantics></math>',
          },
        ],
      }),
    )
    expect(book.chapters.flatMap((c) => c.blocks)).toEqual([
      {
        type: 'paragraph',
        runs: [
          { text: 'Let ' },
          {
            math: [
              {
                tag: 'msup',
                children: [
                  { tag: 'mi', children: ['x'] },
                  { tag: 'mn', children: ['2'] },
                ],
              },
            ],
            alt: 'x squared',
          },
          { text: ' be.' },
        ],
      },
      {
        type: 'paragraph',
        runs: [{ math: [{ tag: 'mrow', children: [{ tag: 'mi', children: ['y'] }] }], display: true }],
      },
    ])
  })
})

describe('readEpub: references and back links', () => {
  it('keeps a reference whose note’s back link is also typed noteref', async () => {
    const book = await readEpub(
      makeEpub({
        files: [
          { name: 'one.xhtml', body: '<p>Said<a id="r1" epub:type="noteref" href="notes.xhtml#n1">1</a> once.</p>' },
          { name: 'notes.xhtml', body: '<p><a id="n1" epub:type="noteref" href="one.xhtml#r1">1</a> The note.</p>' },
        ],
      }),
    )
    expect(book.chapters[0]?.blocks[0]).toEqual({
      type: 'paragraph',
      runs: [{ text: 'Said' }, { note: '1', body: [[{ text: 'The note.' }]] }, { text: ' once.' }],
    })
  })
})

describe('readEpub: narration (media overlays)', () => {
  const readAlong = new Uint8Array(readFileSync(new URL('../../../fixtures/imports/read-along.epub', import.meta.url)))
  const mp3 = (name: string) => readFileSync(new URL(`../../../fixtures/audio/${name}`, import.meta.url)).length

  it('reads the clips in reading order, with their text and times, and the audio files they use', async () => {
    const book = await readEpub(readAlong)
    const overlay = book.overlay
    expect(overlay?.narrator).toBe('Rex Reader')
    expect(overlay?.durationMs).toBe(20_000)
    expect(overlay?.audio.map((a) => [a.path, a.bytes])).toEqual([
      ['OEBPS/audio/chapter-1.mp3', mp3('chapter-1.mp3')],
      ['OEBPS/audio/chapter-2.mp3', mp3('chapter-2.mp3')],
    ])
    expect(overlay?.clips).toHaveLength(10)
    expect(overlay?.clips.map((c) => [c.audio, c.beginMs, c.endMs])).toEqual([
      [0, 0, 2000],
      [0, 2000, 4000],
      [0, 4000, 6000],
      [0, 6000, 8000],
      [0, 8000, 9900],
      [1, 0, 2000],
      [1, 2000, 4000],
      [1, 4000, 6000],
      [1, 6000, 8000],
      [1, 8000, 9900],
    ])
    expect(overlay?.clips[0]?.text).toMatch(/^River orchard letter .* quiet bridge\.$/)
    expect(overlay?.clips[5]?.text).toMatch(/^[A-Z][a-z]+ .*\.$/)
    const firstChapter = book.chapters[0]?.blocks.flatMap((b) => ('runs' in b ? b.runs : []))
    expect(firstChapter?.map((r) => ('text' in r ? r.text : '')).join('')).toContain(overlay?.clips[1]?.text)
  })

  it('keeps the audio entries as slices of the file when it is read as a Blob', async () => {
    const book = await readEpub(new Blob([readAlong]))
    const audio = book.overlay?.audio[1]
    expect(audio?.entry.blob()?.size).toBe(mp3('chapter-2.mp3'))
    expect(book.chapters.map((c) => c.title)).toEqual(['Chapter One', 'Chapter Two', 'Afterword'])
  })

  /** An EPUB whose first spine file, `firstBody`, is narrated by `clips` from a.mp3 and b.mp3. */
  const narrated = (clips: { id: string; audio: string; begin: string; end: string }[], firstBody: string) =>
    makeEpub({
      files: [
        { name: 'one.xhtml', body: firstBody },
        { name: 'two.xhtml', body: body('Two') },
        { name: 'three.xhtml', body: body('Three') },
      ],
      overlays: {
        duration: '0:00:09',
        audio: [
          { name: 'a.mp3', data: new Uint8Array(100) },
          { name: 'b.mp3', data: new Uint8Array(200) },
        ],
        smil: [{ file: 'one.xhtml', duration: '0:00:09', clips }],
      },
    })

  it('drops a clip whose element is missing or empty, or longer than 4,000 characters, and collapses whitespace', async () => {
    const book = await readEpub(
      narrated(
        [
          { id: 'gone', audio: 'a.mp3', begin: '0s', end: '1s' },
          { id: 'empty', audio: 'a.mp3', begin: '1s', end: '2s' },
          { id: 'long', audio: 'a.mp3', begin: '2s', end: '3s' },
          { id: 'kept', audio: 'b.mp3', begin: '3s', end: '4s' },
          { id: 'nested', audio: 'a.mp3', begin: '4s', end: '5s' },
        ],
        `${body('One')}<p><span id="empty">  </span><span id="long">${'x'.repeat(4001)}</span><span id="kept">Kept
          as   one &amp; line.</span></p><div id="nested"><p>Two</p><p>paragraphs.</p></div>`,
      ),
    )
    expect(book.overlay?.clips).toEqual([
      { text: 'Kept as one & line.', audio: 0, beginMs: 3000, endMs: 4000 },
      { text: 'Two paragraphs.', audio: 1, beginMs: 4000, endMs: 5000 },
    ])
    expect(book.overlay?.audio.map((a) => a.path)).toEqual(['OEBPS/audio/b.mp3', 'OEBPS/audio/a.mp3'])
    expect(book.overlay?.narrator).toBeNull()
  })

  it('leaves the readings of furigana out of a clip’s text, as they are out of the page’s', async () => {
    const book = await readEpub(
      narrated(
        [{ id: 'line', audio: 'a.mp3', begin: '0s', end: '1s' }],
        `${body('One')}<p><span id="line"><ruby>漢字<rp>（</rp><rt>かんじ</rt><rp>）</rp></ruby>を読む。</span></p>`,
      ),
    )
    expect(book.overlay?.clips.map((clip) => clip.text)).toEqual(['漢字を読む。'])
    expect(JSON.stringify(book.chapters)).toContain('"ruby":"かんじ"')
  })

  it('drops a clip the server would refuse, so one can’t fail the narration: a NUL, or a time past 48 hours', async () => {
    const book = await readEpub(
      narrated(
        [
          { id: 'nul', audio: 'a.mp3', begin: '0s', end: '1s' },
          { id: 'late', audio: 'a.mp3', begin: '0s', end: '49:00:00' },
          { id: 'kept', audio: 'a.mp3', begin: '1s', end: '2s' },
        ],
        `${body('One')}<p id="nul">Bad\u0000text.</p><p id="late">Too late.</p><p id="kept">Kept.</p>`,
      ),
    )
    expect(book.overlay?.clips.map((c) => c.text)).toEqual(['Kept.'])
  })

  it('drops a clip whose audio file isn’t in the EPUB', async () => {
    const book = await readEpub(
      narrated(
        [
          { id: 'one', audio: 'missing.mp3', begin: '0s', end: '1s' },
          { id: 'one', audio: 'a.mp3', begin: '1s', end: '2s' },
        ],
        `${body('One')}<p id="one">The sentence.</p>`,
      ),
    )
    expect(book.overlay?.clips).toEqual([{ text: 'The sentence.', audio: 0, beginMs: 1000, endMs: 2000 }])
    expect(book.overlay?.audio.map((a) => a.path)).toEqual(['OEBPS/audio/a.mp3'])
  })

  it('takes the duration from the clips’ ends in each audio file when the EPUB gives none', async () => {
    const withoutDuration = makeEpub({
      files: [
        { name: 'one.xhtml', body: `${body('One')}<p id="one">Words.</p><p id="two">More.</p>` },
        { name: 'two.xhtml', body: body('Two') },
        { name: 'three.xhtml', body: body('Three') },
      ],
      overlays: {
        duration: '',
        audio: [
          { name: 'a.mp3', data: new Uint8Array(100) },
          { name: 'b.mp3', data: new Uint8Array(100) },
        ],
        smil: [
          {
            file: 'one.xhtml',
            duration: '',
            clips: [
              { id: 'one', audio: 'a.mp3', begin: '1s', end: '2.5s' },
              { id: 'two', audio: 'b.mp3', begin: '0s', end: '4s' },
            ],
          },
        ],
      },
    })
    expect((await readEpub(withoutDuration)).overlay?.durationMs).toBe(6500)
  })

  it('passes over a SMIL file that can’t be read, and keeps the rest of the narration and the book', async () => {
    const clipOf = (id: string) => ({ id, audio: 'a.mp3', begin: '0s', end: '1s' })
    const epub = makeEpub({
      files: [
        { name: 'one.xhtml', body: `${body('One')}<p id="one">First.</p>` },
        { name: 'two.xhtml', body: `${body('Two')}<p id="two">Second.</p>` },
        { name: 'three.xhtml', body: body('Three') },
      ],
      overlays: {
        duration: '0:00:02',
        audio: [{ name: 'a.mp3', data: new Uint8Array(100) }],
        smil: [
          { file: 'one.xhtml', duration: '0:00:01', clips: [clipOf('one')] },
          { file: 'two.xhtml', duration: '0:00:01', clips: [clipOf('two')] },
        ],
      },
    })
    const name = new TextEncoder().encode('OEBPS/smil/one.xhtml.smil')
    const header = epub.findIndex((_, i) => name.every((byte, k) => epub[i + k] === byte))
    epub.fill(0xff, header + name.length, header + name.length + 8)
    const book = await readEpub(epub)
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
    expect(book.overlay?.clips.map((c) => c.text)).toEqual(['Second.'])
  })

  it('has no overlay for an EPUB without narration, or whose clips all miss', async () => {
    const plain = makeEpub({ files: [{ name: 'one.xhtml', body: body('One') + body('Two') + body('Three') }] })
    expect((await readEpub(plain)).overlay).toBeNull()
    const missed = narrated([{ id: 'gone', audio: 'a.mp3', begin: '0s', end: '1s' }], body('One'))
    expect((await readEpub(missed)).overlay).toBeNull()
  })
})
