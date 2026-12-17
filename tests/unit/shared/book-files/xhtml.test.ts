import { describe, expect, it } from 'vitest'
import { type PageContext, pageToXhtml } from '~/shared/book-files/xhtml'
import { EVERY_KIND, paragraph, SQUARE, storedImageSrc, storedPages } from '../../../support/shared/book-pages'

/** Chapters 1 and 2 have files, and pictures 1 and 3; anything else is missing. */
const context = (page = 1): PageContext => ({
  page,
  chapterFile: (place) => (place === 1 || place === 2 ? `chapter-000${place}.xhtml` : null),
  imageFile: (n) => (n === 1 || n === 3 ? `../images/${n}.png` : null),
})

const onlyPage = (blocks: Parameters<typeof storedPages>[0]) => {
  const pages = storedPages(blocks, [1, 2, 3])
  expect(pages).toHaveLength(1)
  return pages[0] as string
}

const every = () => pageToXhtml(onlyPage(EVERY_KIND), context(4))

describe('pageToXhtml', () => {
  it('closes line breaks', () => {
    const { body } = every()
    expect(body).toContain('One line<br/>and the next')
    expect(body).not.toMatch(/<br>/)
  })

  it('closes a picture, points it at its file, and drops its loading hints and the link to itself', () => {
    const { body } = every()
    expect(onlyPage(EVERY_KIND)).toContain(`<a href="${storedImageSrc(1)}">`)
    expect(body).toContain(
      '<figure><img src="../images/1.png" alt="A map" width="640" height="480"/><figcaption>The map</figcaption></figure>',
    )
    expect(body).not.toMatch(/loading=|decoding=|\/account\/books/)
  })

  it('drops a picture with no file and keeps its caption, or the whole figure when it has none', () => {
    const { body } = every()
    expect(body).toContain('<figure><figcaption>A lost picture’s caption</figcaption></figure>')
    expect(body).toContain('<figure><img src="../images/3.png" alt="No caption" width="640" height="480"/></figure>')
    expect(pageToXhtml(onlyPage([{ type: 'image', image: 2, alt: 'Gone' }]), context()).body).toBe('')
  })

  it('points a chapter link at its chapter’s file, or makes it plain text when there is no such chapter', () => {
    const { body } = every()
    expect(body).toContain('<a href="chapter-0002.xhtml">the next chapter</a>')
    expect(body).toContain('<span> and a lost one</span>')
    expect(body).not.toContain('data-chapter')
  })

  it('makes each note marker an EPUB note reference and each note an EPUB footnote, numbered by page', () => {
    const { body } = every()
    expect(body).toContain(
      '<sup class="note-ref"><a epub:type="noteref" role="doc-noteref" href="#note-4-1" id="ref-4-1">1</a></sup>',
    )
    expect(body).toContain(
      '<aside epub:type="footnote" role="doc-footnote" id="note-4-1"><p>The note’s first paragraph.</p><p>See <a href="chapter-0002.xhtml">two</a></p></aside>',
    )
    expect(body).not.toMatch(/<button|data-note|data-mark|class="notes"/)
  })

  it('gives every note on a page its own id', () => {
    const page = onlyPage([
      paragraph({ text: 'a' }, { note: '*', body: [[{ text: 'first' }]] }),
      paragraph({ text: 'b' }, { note: '†', body: [[{ text: 'second' }]] }),
    ])
    const { body } = pageToXhtml(page, context(2))
    expect(body).toContain('href="#note-2-1" id="ref-2-1">*</a>')
    expect(body).toContain('href="#note-2-2" id="ref-2-2">†</a>')
    expect(body).toContain(
      'id="note-2-1"><p>first</p></aside><aside epub:type="footnote" role="doc-footnote" id="note-2-2">',
    )
  })

  it('puts maths in the MathML namespace without its TeX, keeping its alt text, and says the page has some', () => {
    const { body, math } = every()
    expect(body).toContain(
      '<math xmlns="http://www.w3.org/1998/Math/MathML" alttext="x squared"><msup><mi>x</mi><mn>2</mn></msup></math>',
    )
    expect(body).not.toContain('data-tex')
    expect(math).toBe(true)
    expect(pageToXhtml(onlyPage([paragraph({ ...SQUARE, display: true })]), context()).body).toMatch(
      /^<p><math xmlns="http:\/\/www.w3.org\/1998\/Math\/MathML" display="block" alttext="x squared">/,
    )
    expect(pageToXhtml(onlyPage([paragraph({ text: 'No maths' })]), context()).math).toBe(false)
  })

  it('keeps a code block’s language and its escaped text', () => {
    expect(every().body).toContain('<pre data-lang="python">print("&lt;hi&gt; &amp; bye")</pre>')
  })

  it('moves headings up a level, under the chapter’s own heading', () => {
    const { body } = every()
    expect(body).toContain('<h2>A section</h2>')
    expect(body).toContain('<h3>A subsection</h3>')
    expect(body).not.toMatch(/<h4/)
  })

  it('drops U+FFFE and U+FFFF, which XML can’t hold, from a page stored before they were stripped', () => {
    expect(pageToXhtml('<p>a\ufffeb\uffffc</p>', context()).body).toBe('<p>abc</p>')
  })

  it('writes any named entity an older page holds as a number, leaving XML’s own five', () => {
    const page =
      '<p>a&nbsp;b&mdash;c &amp; &lt;d&gt; &quot;e&quot; &apos;f&apos; &#8217; &#x2019; &notanentity; &semi; &not;</p>'
    expect(pageToXhtml(page, context()).body).toBe(
      '<p>a&#160;b&#8212;c &amp; &lt;d&gt; &quot;e&quot; &apos;f&apos; &#8217; &#x2019; &amp;notanentity; &#59; &#172;</p>',
    )
  })

  it('writes a reading as a plain <rt>, as XML has no attribute without a value', () => {
    const page = onlyPage([paragraph({ text: '漢字', ruby: 'かんじ', style: 'em' })])
    expect(pageToXhtml(page, context()).body).toBe('<p><em><ruby>漢字<rt>かんじ</rt></ruby></em></p>')
  })
})
