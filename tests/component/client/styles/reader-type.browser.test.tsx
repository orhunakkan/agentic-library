import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ARTICLE_CLASS, PageBody } from '~/client/features/reader/Page'
import { RunCodeContext } from '~/client/features/run-code/RunButtons'
import type { BookContent, ChapterBook, PagedBook } from '~/shared/content/schema'
import { readerViewAt } from '../../../support/client/reader-view'
import { mountAt } from '../../../support/client/router'

/** The page's Run buttons ask for the chapter's listings when pressed, which nothing here does. */
vi.mock('~/server/functions', () => ({ getChapterListings: vi.fn() }))

/** A page of an imported book with every part whose weight or spacing the settings touch. */
const chapters: ChapterBook = {
  kind: 'chapter',
  slug: 'essays',
  chapters: [
    {
      id: 'ch_1',
      slug: 'history',
      title: 'History',
      pages: [
        `<p data-body>There is <strong>one</strong> <b>mind <strong data-nested>common</strong></b> to <code>all</code>.</p>
         <h2>A heading <strong>of weight</strong></h2><h3>Smaller</h3><h4>Smallest</h4>
         <p class="question">A question <b>asked</b>?</p>
         <table><tbody><tr><th>Name <strong>here</strong></th><td>cell</td></tr></tbody></table>
         <math><mi>x</mi></math>
         <pre data-lang="python"><code>print(1)</code></pre>`,
      ],
    },
  ],
}

/** A printed page with Arabic in a paragraph and in a heading, and a glossed word. */
const printed: PagedBook = {
  kind: 'paged',
  slug: 'confessions',
  startPage: 7,
  endPage: 7,
  chapters: [{ id: 'ch_1', title: 'Introduction', startPage: 7, endPage: 7, children: [] }],
  pages: [
    {
      pageNumber: 7,
      blocks: [
        {
          id: 'b1',
          type: 'heading',
          depth: 2,
          alignment: 'center',
          content: [{ type: 'arabic', text: 'باب' }],
        },
        {
          id: 'b2',
          type: 'paragraph',
          alignment: 'justify',
          content: [
            { type: 'text', text: 'The seeker turned to ' },
            { type: 'text', text: 'kalam', gloss: 'Scholastic theology' },
            { type: 'arabic', text: 'بسم الله' },
          ],
        },
      ],
      footnotes: [],
    },
  ],
}

const VARIABLES = [
  '--reader-weight',
  '--reader-letter-spacing',
  '--reader-word-spacing',
  '--reader-margin',
  '--reader-measure',
]

beforeEach(() => {
  const clear = () => {
    for (const name of VARIABLES) document.documentElement.style.removeProperty(name)
  }
  clear()
  return clear
})

const set = (name: string, value: string | number) => document.documentElement.style.setProperty(name, String(value))

async function mountPage(content: BookContent, href: string, dir: 'ltr' | 'rtl' = 'ltr') {
  await mountAt(
    href,
    <RunCodeContext.Provider value={{ open: () => {} }}>
      <div data-tone="default">
        <article data-testid="reader-page" dir={dir} className={ARTICLE_CLASS}>
          <PageBody view={readerViewAt(content, href)} onFootnote={() => {}} onRoot={() => {}} />
        </article>
      </div>
    </RunCodeContext.Provider>,
  )
  await expect.element(page.getByTestId('reader-page')).toBeInTheDocument()
}
const mountChapter = (dir?: 'ltr' | 'rtl') => mountPage(chapters, '/read/essays/history', dir)
const mountPrinted = () => mountPage(printed, '/read/confessions/7')

function styleOf(selector: string): CSSStyleDeclaration {
  const element = document.querySelector(`[data-testid="reader-page"] ${selector}`)
  if (!element) throw new Error(`no ${selector}`)
  return getComputedStyle(element)
}
const weight = (selector: string) => Number(styleOf(selector).fontWeight)
const article = () => getComputedStyle(page.getByTestId('reader-page').element())
/** A computed length in pixels, with `normal` as the 0 it stands for. */
const px = (value: string) => (value === 'normal' ? 0 : Number.parseFloat(value))

describe('the reader’s text weight', () => {
  it.each([
    { name: 'regular, as without a setting', text: undefined, body: 400, strong: 700, heading: 650, title: 500 },
    { name: 'light', text: 300, body: 300, strong: 600, heading: 550, title: 400 },
    { name: 'medium', text: 500, body: 500, strong: 800, heading: 750, title: 600 },
    { name: 'bold', text: 600, body: 600, strong: 900, heading: 850, title: 700 },
  ])('draws the body, emphasis, headings and title apart at $name', async (step) => {
    if (step.text) set('--reader-weight', step.text)
    await mountChapter()
    expect(weight('[data-body]')).toBe(step.body)
    expect(weight('[data-body] > strong')).toBe(step.strong)
    expect(weight('[data-body] > b')).toBe(step.strong)
    for (const selector of ['h2', 'h3', 'h4', 'p.question', 'th']) expect(weight(selector), selector).toBe(step.heading)
    expect(weight('[data-testid="reader-chapter-title"]')).toBe(step.title)
    /** Emphasis in what is already heavy, or in emphasis, is the browser's own `bolder`. */
    for (const selector of ['h2 strong', 'p.question b', 'th strong', '[data-nested]'])
      expect(weight(selector), selector).toBe(900)
    expect(weight('td')).toBe(step.body)
  })

  it('leaves the Run buttons as they are', async () => {
    set('--reader-weight', 600)
    await mountChapter()
    expect(weight('[data-run-layer]')).toBe(400)
  })

  it('leaves the page number as it is', async () => {
    set('--reader-weight', 600)
    await mountPrinted()
    expect(weight('[data-testid="reader-page-number"]')).toBe(400)
  })

  it('leaves Arabic at the one weight its font has, and as heavy as before in a heading', async () => {
    set('--reader-weight', 600)
    await mountPrinted()
    expect(weight('p .arabic')).toBe(400)
    expect(weight('h2 .arabic')).toBe(650)
  })
})

describe('the reader’s letter and word spacing', () => {
  it('is none without a setting', async () => {
    await mountChapter()
    expect(px(article().letterSpacing)).toBe(0)
    expect(px(article().wordSpacing)).toBe(0)
  })

  it('spaces the text by the type’s size', async () => {
    set('--reader-letter-spacing', '0.12em')
    set('--reader-word-spacing', '0.16em')
    await mountChapter()
    for (const selector of ['[data-body]', 'h2', 'td']) {
      expect(px(styleOf(selector).letterSpacing), selector).toBeCloseTo(19 * 0.12, 2)
      expect(px(styleOf(selector).wordSpacing), selector).toBeCloseTo(19 * 0.16, 2)
    }
  })

  it('leaves code, maths and the Run buttons alone', async () => {
    set('--reader-letter-spacing', '0.12em')
    set('--reader-word-spacing', '0.16em')
    await mountChapter()
    for (const selector of ['pre', 'pre code', '[data-body] code', 'math', '[data-run-layer]']) {
      expect(px(styleOf(selector).letterSpacing), selector).toBe(0)
      expect(px(styleOf(selector).wordSpacing), selector).toBe(0)
    }
  })

  it('leaves Arabic and the page number alone', async () => {
    set('--reader-letter-spacing', '0.12em')
    set('--reader-word-spacing', '0.16em')
    await mountPrinted()
    for (const selector of ['.arabic', '[data-testid="reader-page-number"]']) {
      expect(px(styleOf(selector).letterSpacing), selector).toBe(0)
      expect(px(styleOf(selector).wordSpacing), selector).toBe(0)
    }
  })

  it('spaces a glossed phrase as the text around it, though it is a button', async () => {
    set('--reader-letter-spacing', '0.12em')
    set('--reader-word-spacing', '0.16em')
    await mountPrinted()
    expect(styleOf('.gloss').letterSpacing).toBe(styleOf('p:has(.gloss)').letterSpacing)
    expect(styleOf('.gloss').wordSpacing).toBe(styleOf('p:has(.gloss)').wordSpacing)
  })

  it('spaces only the words in a right-to-left book, as its letters join', async () => {
    set('--reader-letter-spacing', '0.12em')
    set('--reader-word-spacing', '0.16em')
    await mountChapter('rtl')
    expect(px(styleOf('[data-body]').letterSpacing)).toBe(0)
    expect(px(styleOf('[data-body]').wordSpacing)).toBeCloseTo(19 * 0.16, 2)
  })
})

describe('the reader’s margins', () => {
  it.each([
    { name: 'normal, as without a setting', margin: undefined, phone: 20, small: 40, wide: 84, width: 844 },
    { name: 'narrow', margin: 0.5, phone: 10, small: 20, wide: 42, width: 760 },
    { name: 'wide', margin: 1.75, phone: 35, small: 70, wide: 147, width: 970 },
  ])('pads the page’s sides, and keeps the line’s length, at $name', async (step) => {
    if (step.margin) set('--reader-margin', step.margin)
    await page.viewport(390, 800)
    await mountChapter()
    expect(px(article().paddingLeft)).toBe(step.phone)
    expect(px(article().paddingRight)).toBe(step.phone)
    await page.viewport(700, 800)
    expect(px(article().paddingLeft)).toBe(step.small)
    await page.viewport(1400, 900)
    expect(px(article().paddingLeft)).toBe(step.wide)
    expect(px(article().width)).toBe(step.width)
    expect(page.getByTestId('reader-page').element().clientWidth - 2 * step.wide, 'the line').toBe(674)
  })
})
