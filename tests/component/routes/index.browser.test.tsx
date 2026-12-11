import '~/client/styles/app.css'
import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import {
  BOOK_FILE,
  BOOK_TITLE,
  FEATURE_ASK,
  HIGHLIGHTS,
  OPENING,
  OPENING_CHAPTER,
  READ_ALOUD,
  READER_ASK,
} from '~/client/features/home/sample'
import { Route } from '~/routes/index'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../support/client/i18n'
import { pageText } from '../../support/client/page-text'
import { mountRoute } from '../../support/client/router'

const SOURCE = 'https://github.com/example/folio'
/** A reader's name stays as it is in every language, so it's accented here. */
const VIEWER = { username: 'émïlé', role: 'member' as const }

/**
 * Opens the home page and every one of its questions, whose answers sit closed in a `<details>` until clicked, on a
 * wide screen, where every part of the previews shows.
 */
async function openHome(locale: TestLocale, signedIn: boolean, sourceUrl: string | null) {
  await page.viewport(1280, 900)
  const router = await mountRoute(Route, '/', { sourceUrl }, { context: { viewer: signedIn ? VIEWER : null, locale } })
  await expect.element(page.getByTestId('home-title')).toBeVisible()
  for (const details of document.querySelectorAll('details')) details.open = true
  return router
}

const STATES: [string, boolean, string | null][] = [
  ['signed out, with the code linked', false, SOURCE],
  ['signed in, with no code linked', true, null],
]

/**
 * The sample book's own text, which the previews show as it is in every language: Austen's sentences, its title, its
 * chapters' titles and its file's name. Each is taken out of the page's lines before they're checked, whatever its
 * case, as a heading may show it in capitals, so the words around it still are.
 */
const BOOK_TEXT = [
  ...OPENING.map((passage) => passage.text),
  READER_ASK.quote.text,
  FEATURE_ASK.quote.text,
  ...HIGHLIGHTS.items.map((item) => item.passage.text),
  BOOK_TITLE,
  OPENING_CHAPTER,
  READ_ALOUD.title,
  BOOK_FILE,
].map((text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'))
const withoutBookText = (lines: string[]) =>
  lines.map((line) => BOOK_TEXT.reduce((rest, text) => rest.replace(text, ' '), line))

/**
 * The © line is the site owner's name, “Aa” shows a typeface, not a word, and the addresses the questions give are the
 * server's own.
 */
const ALLOWED = ['Folio', 'Orhun', 'Akkan', 'Aa', 'api', 'mcp', 'koreader']

describe('the home page’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, signedIn, sourceUrl) => {
    const router = await openHome('en', signedIn, sourceUrl)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, signedIn, sourceUrl) => {
    const router = await openHome('en-XA', signedIn, sourceUrl)
    expect(untranslatedWords(withoutBookText([pageTitle(router), ...visibleText(document.body)]), ALLOWED)).toEqual([])
  })
})
