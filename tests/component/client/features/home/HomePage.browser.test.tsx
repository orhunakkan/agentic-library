import '~/client/styles/app.css'
import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { HERO_LINE } from '~/client/features/home/Hero'
import { HomePage } from '~/client/features/home/HomePage'
import type { Viewer } from '~/server/auth'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { testI18n } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const SOURCE = 'https://github.com/example/folio'
/** The hero's line as an English page shows it. */
const heroLine = testI18n('en')._(HERO_LINE)
const SIGNED_IN: Viewer = { username: 'reader', role: 'member' }

const features = page.getByRole('region', { name: 'One app for reading, listening and remembering.' })
const featureRows = features.getByRole('article')
/** A row's label is the coloured line above its title, the row's first paragraph. */
const rowLabel = (row: Element) => row.querySelector('p')?.textContent
const featureRow = (label: string) => featureRows.filter({ has: page.getByText(label, { exact: true }) })

const more = page.getByRole('region', { name: 'And everything around the reading.' })
const tile = (title: string) => more.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) })

const faq = page.getByRole('region', { name: 'Questions' })
/** Opens a FAQ answer, which sits closed in its `<details>` until the question is clicked. */
async function openQuestion(question: string) {
  await faq.getByText(question, { exact: true }).click()
}

const mountHome = (viewer: Viewer | null, sourceUrl: string | null = null) =>
  mountAt('/', <HomePage viewer={viewer} sourceUrl={sourceUrl} />, { viewer })

describe.each([
  ['signed out', null],
  ['signed in', SIGNED_IN],
] as const)('HomePage, %s', (_, viewer) => {
  it('has no accessibility problems', async () => {
    await mountHome(viewer, SOURCE)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('names AI in the hero’s pill, and keeps one h1', async () => {
    await mountHome(viewer)
    await expect.element(page.getByText('A reading app with AI that won’t spoil the ending')).toBeVisible()
    await expect.element(page.getByText(heroLine)).toBeVisible()
    expect(page.getByRole('heading', { level: 1 }).elements()).toHaveLength(1)
  })

  it('shows the five feature rows in order, with Ask the AI first', async () => {
    await mountHome(viewer)
    await expect.element(featureRows.first()).toBeVisible()
    expect(featureRows.elements().map(rowLabel)).toEqual([
      'Ask the AI',
      'Listen',
      'Remember',
      'Your own books',
      'Read your way',
    ])
    expect(features.getByRole('heading', { level: 3 }).elements()).toHaveLength(5)
  })

  it('says where the AI helps in the Listen and Remember rows', async () => {
    await mountHome(viewer)
    await expect.element(featureRow('Listen')).toMatchTextContent(/ask .* out loud/i)
    await expect.element(featureRow('Remember')).toMatchTextContent('Ask makes the cards')
  })

  it('names PDF and audiobooks among your own books', async () => {
    await mountHome(viewer)
    await expect.element(featureRow('Your own books')).toMatchTextContent('PDF')
    await expect.element(featureRow('Your own books')).toMatchTextContent('M4B')
  })

  it('doesn’t suggest reading settings work without an account', async () => {
    await mountHome(viewer)
    await expect
      .element(featureRow('Read your way'))
      .toMatchTextContent('your theme, font, spacing and width follow you to every device')
    await expect.element(featureRow('Read your way')).not.toMatchTextContent('with an account')
  })

  it('shows the smaller features in order, after the rows', async () => {
    await mountHome(viewer)
    await expect.element(more).toBeVisible()
    expect(
      more
        .getByRole('heading', { level: 3 })
        .elements()
        .map((h) => h.textContent),
    ).toEqual([
      'Look up any word',
      'X-Ray: who’s who so far',
      'Run the code in a book',
      'Read GitHub repositories',
      'Connect an AI agent',
      'Send highlights to Readwise',
      'Reading goals and streaks',
      'Shelves and ratings',
      'Read and listen offline',
      'Install it as an app',
      'Pick up on any device',
      'Sign in with a passkey',
    ])
    const sections = page.getByRole('main').getByRole('heading', { level: 2 }).elements()
    expect(sections.map((h) => h.textContent)).toContain('And everything around the reading.')
    expect(features.element().compareDocumentPosition(more.element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('says they come with an account', async () => {
    await mountHome(viewer)
    await expect.element(more.getByText('With your account.', { exact: true })).toBeVisible()
    await expect.element(tile('Install it as an app')).not.toMatchTextContent('No account needed')
    await expect
      .element(tile('Install it as an app'))
      .toMatchTextContent('On Android, the installed app is in the share menu, for links and book files.')
    await expect.element(tile('Read and listen offline')).toMatchTextContent('a GitHub repository you’ve added')
    await expect.element(tile('Read and listen offline')).toMatchTextContent('an audiobook')
    await expect.element(tile('Connect an AI agent')).toMatchTextContent('Claude can sign in to Folio')
    await expect.element(tile('Connect an AI agent')).toMatchTextContent('access token')
    await expect.element(tile('Connect an AI agent')).toMatchTextContent('only up to your place')
    await expect.element(tile('Send highlights to Readwise')).toMatchTextContent('Obsidian, Notion and others')
  })

  it('says reading needs an account, since Folio doesn’t come with books, and what else it adds', async () => {
    await mountHome(viewer)
    await openQuestion('Do I need an account to read?')
    const answer = faq.getByText(/^Yes\. Folio doesn’t come with books: you bring your own/)
    for (const feature of ['Ask the AI', 'audiobooks', 'flashcards', 'offline reading', 'passkeys'])
      await expect.element(answer).toMatchTextContent(feature)
  })

  it('answers whether Folio works offline', async () => {
    await mountHome(viewer)
    await openQuestion('Does Folio work offline?')
    const answer = faq.getByText(/Downloads are removed when you sign out\./)
    await expect.element(answer).toBeVisible()
    await expect.element(answer).toMatchTextContent('a GitHub repository you’ve added')
    await expect.element(answer).toMatchTextContent('an audiobook')
    await expect.element(answer).toMatchTextContent('Your account page lists what this device keeps')
    await expect.element(answer).toMatchTextContent('highlight, add notes and bookmark in a downloaded book offline')
  })

  it('answers whether a script or an AI agent can use the library, with a token and an account', async () => {
    await mountHome(viewer)
    await openQuestion('Can a script or an AI agent use my library?')
    const answer = faq.getByText(/^Yes, through Folio’s API\./)
    await expect.element(answer).toMatchTextContent('access token on your account page')
    await expect.element(answer).toMatchTextContent('A read-only token can’t change anything')
    await expect.element(answer).toMatchTextContent('change and delete highlights, saved articles and shelves')
    await expect.element(answer).toMatchTextContent('Folio’s MCP server at /api/mcp')
    await expect.element(answer).toMatchTextContent('on your own AI key, only up to your place')
    await expect.element(answer).toMatchTextContent('Claude can connect by signing in, with no token')
  })

  it('answers whether highlights can go to Readwise, and on to other apps', async () => {
    await mountHome(viewer)
    await openQuestion('Can my highlights go to Readwise, Obsidian or Notion?')
    const answer = faq.getByText(/^Yes, through Readwise\./)
    await expect.element(answer).toMatchTextContent('Readwise access token')
    await expect.element(answer).toMatchTextContent('Obsidian, Notion and others')
  })

  it('answers whether KOReader can keep its place in step with Folio', async () => {
    await mountHome(viewer)
    await openQuestion('Can KOReader keep my place in step with Folio?')
    const answer = faq.getByText(/^Yes, with KOReader’s Progress sync\./)
    await expect.element(answer).toMatchTextContent('/koreader')
    await expect.element(answer).toMatchTextContent('e-reader key')
    await expect.element(answer).toMatchTextContent('EPUB or PDF')
    await expect.element(answer).toMatchTextContent('your place, not highlights')
  })

  it('links the source code from the open-source question', async () => {
    await mountHome(viewer, SOURCE)
    await openQuestion('Is Folio open source?')
    await expect.element(faq.getByRole('link', { name: 'source code' })).toHaveAttribute('href', SOURCE)
  })

  it('still answers the open-source question with no link when SOURCE_URL is unset', async () => {
    await mountHome(viewer, null)
    await openQuestion('Is Folio open source?')
    await expect.element(faq.getByText(/MIT licence/)).toBeVisible()
    expect(faq.getByRole('link').elements()).toHaveLength(0)
  })

  it('doesn’t mention Storybook', async () => {
    await mountHome(viewer)
    await expect.element(page.getByRole('main')).toBeVisible()
    expect(document.body.textContent).not.toMatch(/storybook/i)
  })
})

describe('HERO_LINE', () => {
  it('tells a visitor that Folio has an AI that answers from the book', () => {
    expect(heroLine).toContain('Ask the AI about what you’re reading')
  })
})
