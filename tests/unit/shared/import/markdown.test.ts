import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DraftChapter } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import { readMarkdownFile, readMarkdownZip, summaryOrder } from '~/shared/import/markdown'
import { loadTemml } from '~/shared/import/markdown-maths'
import { renderBlocks } from '~/shared/import/render'
import { makeZip, words } from '../../../fixtures/zip'

const html = (chapter: DraftChapter | undefined) => renderBlocks(chapter?.blocks ?? []).map((b) => b.html)
const image = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/images/${name}`, import.meta.url)))
const chapter = (title: string, n = 320) => `## ${title}\n\n${words(n)}\n`

describe('a single Markdown file', () => {
  it('takes metadata from front matter and splits chapters at the detected level', async () => {
    const book = await readMarkdownFile(
      `---\ntitle: Field Notes\nauthor: Ada Tester\nlanguage: de\n---\n# Field Notes\n\nIntro.\n\n${chapter('One')}${chapter('Two')}${chapter('Three')}`,
      'notes.md',
    )
    expect(book).toMatchObject({ title: 'Field Notes', author: 'Ada Tester', language: 'de', chapterLevel: 2 })
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
  })

  it('takes the details from front matter, and has no cover', async () => {
    const book = await readMarkdownFile(
      '---\ntitle: Garden\ndescription: "Notes from a <b>small</b> garden."\nisbn: 978-0-14-143951-8\npublisher: Me\ndate: 2024-05-01\n---\n# Garden\n\nText.',
      'garden.md',
    )
    expect(book.details).toEqual({
      description: 'Notes from a small garden.',
      isbn: '9780141439518',
      publisher: 'Me',
      publishedYear: 2024,
      series: null,
      seriesNumber: null,
    })
    expect(book.cover).toBeNull()
    expect((await readMarkdownFile('---\nisbn: 123\n---\nText.', 'x.md')).details.isbn).toBeNull()
  })

  it('takes a series and its index from front matter', async () => {
    const book = await readMarkdownFile(
      '---\ntitle: Leviathan Wakes\nseries: "The  Expanse"\nseries_index: 1.5\n---\n# Start\n\nText.',
      'expanse.md',
    )
    expect(book.details).toMatchObject({ series: 'The Expanse', seriesNumber: 1.5 })
    const unnumbered = await readMarkdownFile('---\nseries: Earthsea\nseries_index: first\n---\nText.', 'x.md')
    expect(unnumbered.details).toMatchObject({ series: 'Earthsea', seriesNumber: null })
    const nameless = await readMarkdownFile('---\nseries_index: 2\n---\nText.', 'x.md')
    expect(nameless.details).toMatchObject({ series: null, seriesNumber: null })
  })

  it('takes book.toml’s series and index', async () => {
    const zip = makeZip([
      { name: 'book/book.toml', data: '[book]\ntitle = "Zipped"\nseries = "Handbooks"\nseries_index = 4\n' },
      { name: 'book/src/SUMMARY.md', data: '- [A](a.md)\n' },
      { name: 'book/src/a.md', data: `# A\n\n${words(320)}` },
    ])
    expect((await readMarkdownZip(zip, 'zipped.zip')).details).toMatchObject({ series: 'Handbooks', seriesNumber: 4 })
  })

  it('falls back to the only h1, then the file name, for the title', async () => {
    expect((await readMarkdownFile('# The Title\n\nText.', 'x.md')).title).toBe('The Title')
    expect((await readMarkdownFile('# A\n\n# B\n\nText.', 'two_heads.md')).title).toBe('two heads')
  })

  it('keeps the reader subset and sanitises like an EPUB', async () => {
    const book = await readMarkdownFile(
      [
        'Some *emphasis*, **strong**, `code` and a [link](https://example.com) with ![an image](x.png).',
        '',
        '<script>alert(1)</script>',
        '',
        '<p onclick="steal()">raw <b>html</b> <img src=x onerror=alert(1)></p>',
        '',
        '> quoted',
        '',
        '- one',
        '  - nested',
        '- two',
        '',
        '| a | b |',
        '|---|---|',
        '| 1 | <i>2</i> |',
        '',
        '```js',
        'if (a < b) {',
        '\treturn "<tag>"',
        '}',
        '```',
      ].join('\n'),
      'mixed.md',
    )
    expect(book.chapterLevel).toBeNull()
    expect(html(book.chapters[0])).toEqual([
      '<p>Some <em>emphasis</em>, <strong>strong</strong>, <code>code</code> and a link with .</p>',
      '<p>raw <strong>html</strong></p>',
      '<blockquote><p>quoted</p></blockquote>',
      '<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>',
      '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><em>2</em></td></tr></tbody></table>',
      '<pre data-lang="javascript">if (a &lt; b) {\n  return "&lt;tag&gt;"\n}</pre>',
    ])
  })

  it('keeps the text of an inline element named <constructor>', async () => {
    const book = await readMarkdownFile('plain <constructor>odd</constructor> text and **bold**', 'odd.md')
    expect(html(book.chapters[0])).toEqual(['<p>plain odd text and <strong>bold</strong></p>'])
  })
})

describe('a ZIP of Markdown files', () => {
  it('follows SUMMARY.md, resolving links against its folder, and reads book.toml', async () => {
    const zip = makeZip([
      { name: 'book/book.toml', data: '[book]\ntitle = "Zipped"\nauthors = ["Grace"]\nlanguage = "fr"\n' },
      {
        name: 'book/src/SUMMARY.md',
        data: '# Summary\n\n- [Last first](./c.md)\n- [Then A](a.md#top)\n  - [Nested B](sub/b%20file.md "B")\n- [Again](c.md)\n- [Web](https://example.com/x.md)\n- [Missing](gone.md)\n',
      },
      { name: 'book/src/a.md', data: `# A\n\n${words(320)}` },
      { name: 'book/src/sub/b file.md', data: `# B\n\n${words(320)}` },
      { name: 'book/src/c.md', data: `# C\n\n${words(320)}` },
      { name: 'book/src/unlisted.md', data: `# Unlisted\n\n${words(320)}` },
    ])
    const book = await readMarkdownZip(zip, 'zipped.zip')
    expect(book).toMatchObject({ title: 'Zipped', author: 'Grace', language: 'fr', chapterLevel: 1 })
    expect(book.chapters.map((c) => c.title)).toEqual(['C', 'A', 'B'])
  })

  it('goes in natural path order without SUMMARY.md, skipping hidden files', async () => {
    const zip = makeZip([
      { name: '10-deploy.md', data: `# Deploy\n\n${words(320)}` },
      { name: '2-setup.md', data: `---\ntitle: Not this one\n---\n# Setup\n\n${words(320)}` },
      { name: '1-intro.markdown', data: `---\ntitle: Ordered\nauthor: Ada\n---\n# Intro\n\n${words(320)}` },
      { name: '__MACOSX/._1-intro.md', data: 'resource fork' },
      { name: '.hidden.md', data: '# Hidden' },
      { name: 'image.png', data: new Uint8Array([1, 2, 3]) },
    ])
    const book = await readMarkdownZip(zip, 'ordered.zip')
    expect(book.chapters.map((c) => c.title)).toEqual(['Intro', 'Setup', 'Deploy'])
    expect(book).toMatchObject({ title: 'Ordered', author: 'Ada' })
  })

  it('takes book.toml’s details and a cover.png beside SUMMARY.md', async () => {
    const zip = makeZip([
      {
        name: 'book/book.toml',
        data: '[book]\ntitle = "Zipped"\ndescription = "A [handbook](https://x.test) for teams."\nisbn = "0141439513"\npublisher = "Ourselves"\nyear = "2021"\n[output.html]\ndescription = "not this"\n',
      },
      { name: 'book/src/SUMMARY.md', data: '- [A](a.md)\n' },
      { name: 'book/src/a.md', data: `# A\n\n${words(320)}` },
      { name: 'book/src/cover.png', data: image('wide.png') },
      { name: 'book/src/deeper/cover.jpg', data: image('cover.jpg') },
    ])
    const book = await readMarkdownZip(zip, 'zipped.zip')
    expect(book.details).toEqual({
      description: 'A handbook for teams.',
      isbn: '9780141439518',
      publisher: 'Ourselves',
      publishedYear: 2021,
      series: null,
      seriesNumber: null,
    })
    expect(book.cover).toMatchObject({ from: 'zip', info: { type: 'image/png', width: 900, height: 600 } })
  })

  it('takes a cover at the root, the shallowest first, and skips one that isn’t an image', async () => {
    const zip = makeZip([
      { name: 'a.md', data: `# A\n\n${words(320)}` },
      { name: 'cover.jpg', data: image('cover.jpg') },
      { name: 'notes/cover.png', data: image('wide.png') },
    ])
    expect((await readMarkdownZip(zip, 'a.zip')).cover?.info.type).toBe('image/jpeg')
    const broken = makeZip([
      { name: 'a.md', data: `# A\n\n${words(320)}` },
      { name: 'cover.jpg', data: image('not-an-image.jpg') },
    ])
    const book = await readMarkdownZip(broken, 'a.zip')
    expect(book.cover).toBeNull()
    expect(book.details).toEqual(NO_DETAILS)
  })

  it('refuses a ZIP with no Markdown in it', async () => {
    await expect(readMarkdownZip(makeZip([{ name: 'a.txt', data: 'x' }]), 'a.zip')).rejects.toThrow(/no Markdown/)
  })

  it('summaryOrder lists each linked file once', () => {
    const files = new Set(['a.md', 'b.md'])
    expect(summaryOrder('[x](b.md) [y](a.md) [z](b.md)', 'SUMMARY.md', files)).toEqual(['b.md', 'a.md'])
  })

  it('keeps a link to another chapter’s file, and notes which files start each chapter', async () => {
    const zip = makeZip([
      { name: 'SUMMARY.md', data: '- [List](list.md)\n- [One](answers/one.md)\n- [Two](answers/two%20b.md)\n' },
      {
        name: 'list.md',
        data: `# Questions\n\n1. [First?](answers/one.md)\n2. [**Second**?](<answers/two b.md#part>)\n3. [Web](https://example.com/list.md), [nowhere](gone.md), [summary](SUMMARY.md) and [here](#top)\n\n${words(120)}`,
      },
      { name: 'answers/one.md', data: `# First?\n\n${words(150)}\n\n[← Back to questions](../list.md#section)` },
      { name: 'answers/two b.md', data: `# Second?\n\n${words(150)}` },
    ])
    const book = await readMarkdownZip(zip, 'links.zip')
    expect(book.chapters.map((c) => [c.title, c.anchors])).toEqual([
      ['Questions', ['list.md']],
      ['First?', ['answers/one.md']],
      ['Second?', ['answers/two b.md']],
    ])
    expect(book.chapters[0]?.blocks[0]).toEqual({
      type: 'list',
      ordered: true,
      items: [
        { runs: [{ text: 'First?', link: 'answers/one.md' }] },
        {
          runs: [
            { text: 'Second', style: 'strong', link: 'answers/two b.md' },
            { text: '?', link: 'answers/two b.md' },
          ],
        },
        { runs: [{ text: 'Web, nowhere, summary and here' }] },
      ],
    })
    expect(book.chapters[1]?.blocks.at(-1)).toEqual({
      type: 'paragraph',
      runs: [{ text: '← Back to questions', link: 'list.md' }],
    })
  })

  it('keeps no links in a single Markdown file', async () => {
    const book = await readMarkdownFile('# A\n\nSee [b](b.md).', 'a.md')
    expect(book.chapters[0]?.blocks.at(-1)).toEqual({ type: 'paragraph', runs: [{ text: 'See b.' }] })
    expect(book.chapters[0]?.anchors).toBeUndefined()
  })
})

describe('pictures in Markdown', () => {
  it('reads a ZIP’s pictures beside the chapter, with the title as the caption', async () => {
    const zip = makeZip([
      { name: 'book/one.md', data: `# One\n\n${words(150)}\n\n![Diagram](images/flow.png "The flow")\n` },
      { name: 'book/two.md', data: `# Two\n\n${words(150)}\n\n![](../book/images/flow.png)\n\n![x](nope.png)\n` },
      { name: 'book/three.md', data: `# Three\n\n${words(150)}\n` },
      { name: 'book/images/flow.png', data: image('wide.png') },
    ])
    const book = await readMarkdownZip(zip, 'book.zip')
    expect(book.chapters[0]?.blocks.at(-1)).toEqual({
      type: 'image',
      image: 1,
      alt: 'Diagram',
      caption: [{ text: 'The flow' }],
    })
    expect(book.chapters[2]?.blocks.filter((b) => b.type === 'image')).toEqual([
      { type: 'image', image: 1, alt: '' },
      { type: 'image', image: 2, alt: 'x' },
    ])
    expect(book.pictures.map((p) => [p.key, 'problem' in p ? p.problem : p.type])).toEqual([
      ['book/images/flow.png', 'image/png'],
      ['book/nope.png', 'missing'],
    ])
  })

  it('finds a single file’s relative pictures missing, and its remote ones remote', async () => {
    const book = await readMarkdownFile(
      `# T\n\n${words(20)}\n\n![Local](a.png)\n\n![Web](https://example.com/b.png)\n`,
      'notes.md',
    )
    expect(book.chapters[0]?.blocks.filter((b) => b.type === 'image')).toEqual([
      { type: 'image', image: 1, alt: 'Local' },
      { type: 'image', image: 2, alt: 'Web' },
    ])
    expect(book.pictures).toEqual([
      { key: 'a.png', problem: 'missing' },
      { key: 'https://example.com/b.png', problem: 'remote' },
    ])
  })
})

describe('maths in Markdown', () => {
  it('reads $…$ and $$…$$ as maths runs that keep their TeX, through Temml', async () => {
    const book = await readMarkdownFile('Let $x^2$ grow.\n\n$$\n\\frac{a}{b}\n$$\n\nPay $5 and $10.', 'maths.md', {
      maths: loadTemml,
    })
    const [chapter] = book.chapters
    const [inline, display, money] = chapter?.blocks ?? []
    expect(inline).toMatchObject({
      type: 'paragraph',
      runs: [{ text: 'Let ' }, { tex: 'x^2', math: [{ tag: 'msup' }] }, { text: ' grow.' }],
    })
    expect(display).toMatchObject({ type: 'paragraph', runs: [{ tex: '\\frac{a}{b}', display: true }] })
    expect(money).toEqual({ type: 'paragraph', runs: [{ text: 'Pay $5 and $10.' }] })
  })

  it('loads Temml at the first chapter file of a ZIP that needs it, and only once', async () => {
    let loads = 0
    const maths = async () => {
      loads++
      return loadTemml()
    }
    const zip = makeZip([
      { name: 'a.md', data: '# A\n\nNo maths.' },
      { name: 'b.md', data: '# B\n\nSee $y$.' },
      { name: 'c.md', data: '# C\n\nAnd $z$.' },
    ])
    const book = await readMarkdownZip(zip, 'z.zip', { maths })
    expect(loads).toBe(1)
    expect(JSON.stringify(book.chapters)).toContain('"tex":"z"')
  })
})

describe('maths in Markdown titles', () => {
  it('titles a book whose heading has maths with the TeX, not the converted text', async () => {
    const book = await readMarkdownFile('# The $x^2$ rule\n\nText.', 'x.md', { maths: loadTemml })
    expect(book.title).toBe('The $x^2$ rule')
  })
})

describe('TeX Temml can’t read', () => {
  it('keeps it as code', async () => {
    const book = await readMarkdownFile('Bad $\\frac{1$ here.', 'bad.md', { maths: loadTemml })
    expect(book.chapters[0]?.blocks[0]).toEqual({
      type: 'paragraph',
      runs: [{ text: 'Bad ' }, { text: '\\frac{1', style: 'code' }, { text: ' here.' }],
    })
  })
})
