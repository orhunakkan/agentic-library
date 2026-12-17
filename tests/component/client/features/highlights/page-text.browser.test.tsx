import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { rangeFor, readPage, spanOf } from '~/client/features/highlights/dom-text'
import '~/client/styles/app.css'
import { chapterPageText } from '~/shared/highlights/page-text'
import { chapterPageBlocks } from '~/shared/read-aloud/speech-text'
import { mount } from '../../../../support/client/mount'
import { paragraph, storedPages } from '../../../../support/shared/book-pages'

/** A page as the server stores it, with a reading in a heading, in a style and twice in one sentence. */
const HTML = storedPages([
  { type: 'heading', level: 3, runs: [{ text: '第一', ruby: 'だいいち' }, { text: '章' }] },
  paragraph(
    { text: '私は' },
    { text: '漢字', ruby: 'かんじ' },
    { text: 'を' },
    { text: '読', ruby: 'よ', style: 'strong' },
    { text: 'む。' },
  ),
]).join('')

/** The page as the reader draws it. */
function shownPage(): HTMLElement {
  /** biome-ignore lint/security/noDangerouslySetInnerHtml: the page as `PageBody` writes it, made by the renderer. */
  mount(<article className="prose-reader" lang="ja" dangerouslySetInnerHTML={{ __html: HTML }} />)
  return document.querySelector('article') as HTMLElement
}

describe('the text of a page with furigana', () => {
  it('is the same, to the character, on the server, in speech and in the browser', () => {
    const { text } = readPage(shownPage())
    expect(text).toBe('第一章私は漢字を読む。')
    expect(chapterPageText(HTML)).toBe(text)
    const speech = chapterPageBlocks(HTML)
    expect(speech.text).toBe(text)
    expect(speech.blocks.map(({ start, end }) => text.slice(start, end))).toEqual(['第一章', '私は漢字を読む。'])
  })

  it('gives a highlight after a reading its own words, there and back', () => {
    const page = readPage(shownPage())
    const start = page.text.indexOf('を読む')
    const range = rangeFor(page, start, start + 3)
    expect(range?.startContainer.textContent).toBe('を')
    expect(range?.endContainer.textContent).toBe('む。')
    expect(range && spanOf(page, range)).toEqual({ start, end: start + 3 })
  })

  it('is copied without its readings', async () => {
    const article = shownPage()
    document.getSelection()?.selectAllChildren(article.querySelector('p') as HTMLElement)
    let copied = ''
    document.addEventListener('copy', () => (copied = String(document.getSelection())), { once: true })
    await userEvent.copy()
    expect(copied).toBe('私は漢字を読む。')
  })
})
