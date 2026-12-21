import '~/client/styles/app.css'
import type { AnyRoute } from '@tanstack/react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route as CopyrightRoute } from '~/routes/copyright'
import { Route as CreditsRoute } from '~/routes/credits'
import { Route as DeleteAccountRoute } from '~/routes/delete-account'
import { Route as PrivacyRoute } from '~/routes/privacy'
import { Route as TermsRoute } from '~/routes/terms'
import type { SiteContact } from '~/server/config'
import { loadMessages } from '~/shared/i18n/catalogs'
import { BASES, ENGINE_SOFTWARE, FOLIO_VOICES, LICENCES } from '~/shared/read-aloud/folio-voices'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute } from '../../../../support/client/router'
import { intlWords, timesAsIso } from '../../../../support/client/text-states'

/** The legal pages load the site contact from a server function; here it answers with a fixed address. */
const server = vi.hoisted(() => ({
  getSiteContact: vi.fn(async (): Promise<SiteContact | null> => ({ kind: 'email', value: 'notices@example.org' })),
}))
vi.mock('~/server/functions', () => ({ getSearchIndex: vi.fn(), getSiteContact: server.getSiteContact }))

await loadMessages('de')

const SOURCE = 'https://github.com/example/folio'
/** Words left from the paid plan that no legal page may use again. */
const BILLING_WORDS = /\bPro\b|Paddle|price|subscription|refund/i

const main = page.getByRole('main')

/**
 * The page is one main landmark whose only top-level heading is the page's title. The title is found by its test id,
 * so its role and name are checked too.
 */
async function expectMainAndTitle(titleTestId: string, title: string) {
  await expect.element(main).toBeVisible()
  const heading = page.getByTestId(titleTestId)
  await expect.element(heading).toHaveRole('heading')
  await expect.element(heading).toHaveAccessibleName(title)
  await expect.element(main.getByRole('heading', { level: 1 })).toHaveAccessibleName(title)
}

/** Each part is a region named by its own heading, in order, so a screen reader can list and jump between them. */
async function expectParts(ids: string[]) {
  const headings = ids.map((id) => document.getElementById(id))
  expect(headings.map((heading) => heading?.tagName)).toEqual(ids.map(() => 'H2'))
  const regions = main.getByRole('region')
  expect(regions.elements().map((region) => region.getAttribute('aria-labelledby'))).toEqual(ids)
  for (const [i, heading] of headings.entries())
    await expect.element(regions.nth(i)).toHaveAccessibleName(heading?.textContent ?? '')
}

async function expectContactAndNoBilling() {
  const contact = page.getByTestId('legal-contact').first()
  await expect.element(contact).toHaveRole('link')
  await expect.element(contact).toHaveAccessibleName('notices@example.org')
  await expect.element(contact).toHaveAttribute('href', 'mailto:notices@example.org')
  expect(main.element().textContent).not.toMatch(BILLING_WORDS)
}

/** The link to Folio's code, found by its test id; its name is whatever words the page links. */
async function expectSourceLink(name: string) {
  const source = page.getByTestId('legal-source-link')
  await expect.element(source).toHaveRole('link')
  await expect.element(source).toHaveAccessibleName(name)
  await expect.element(source).toHaveAttribute('href', SOURCE)
}

describe('Terms', () => {
  it('has no accessibility problems', async () => {
    await mountRoute(TermsRoute, '/terms', { sourceUrl: SOURCE })
    await expect.element(page.getByTestId('terms-title')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has the twelve parts in order, the contact, and nothing about billing', async () => {
    await mountRoute(TermsRoute, '/terms', { sourceUrl: null })
    await expectMainAndTitle('terms-title', 'Terms')
    await expectParts([
      'who',
      'free',
      'account',
      'content',
      'use',
      'copyright',
      'providers',
      'ending',
      'warranty',
      'liability',
      'changes',
      'contact',
    ])
    await expectContactAndNoBilling()
    const copyright = page.getByTestId('terms-copyright-link').first()
    await expect.element(copyright).toHaveRole('link')
    await expect.element(copyright).toHaveAccessibleName('Copyright page')
    await expect.element(copyright).toHaveAttribute('href', '/copyright')
  })

  it('links the code only when SOURCE_URL is set', async () => {
    await mountRoute(TermsRoute, '/terms', { sourceUrl: null })
    await expectMainAndTitle('terms-title', 'Terms')
    await expect.element(page.getByTestId('legal-source-link')).not.toBeInTheDocument()
  })

  it('links the repository when SOURCE_URL is set', async () => {
    await mountRoute(TermsRoute, '/terms', { sourceUrl: SOURCE })
    await expectSourceLink('repository')
  })
})

describe('Copyright', () => {
  it('has no accessibility problems', async () => {
    await mountRoute(CopyrightRoute, '/copyright', { sourceUrl: SOURCE })
    await expect.element(page.getByTestId('copyright-title')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has its eight parts, the six notice elements and the contact, and nothing about billing', async () => {
    await mountRoute(CopyrightRoute, '/copyright', { sourceUrl: SOURCE })
    await expectMainAndTitle('copyright-title', 'Copyright')
    await expectParts(['what', 'notice', 'next', 'mistake', 'repeat', 'false', 'other', 'code'])
    await expectContactAndNoBilling()
    const elements = page.getByTestId('copyright-notice-element')
    /** Items of one list, so a screen reader says how many elements a notice needs. */
    for (const element of elements.all()) await expect.element(element).toHaveRole('listitem')
    expect(new Set(elements.elements().map((element) => element.parentElement))).toHaveLength(1)
    expect(elements.elements().map((element) => element.getAttribute('data-key'))).toEqual([
      'who',
      'work',
      'copy',
      'good-faith',
      'accurate',
      'signature',
    ])
    /** Plain text in a part, with no role or name of its own to check. */
    await expect.element(main.getByText('Folio closes an account after its third valid notice.')).toBeVisible()
    await expectSourceLink('source repository')
  })
})

describe('Privacy', () => {
  /** The paragraph listing what an account holds: plain text in a part, with no role or name of its own to check. */
  const accountHolds = main.getByText(/It also holds what you add: your own books/)

  it('has no accessibility problems', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: SOURCE })
    await expect.element(page.getByTestId('privacy-title')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has its parts in order, the contact, and nothing about billing', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expectMainAndTitle('privacy-title', 'Privacy')
    await expectParts(['visiting', 'with-account', 'why', 'notices', 'who-else', 'rights', 'children', 'questions'])
    await expectContactAndNoBilling()
  })

  it('says when a conversation with the book keeps the microphone open', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const voice = main.getByText(/If you ask by voice, your browser turns your speech into text/)
    await expect.element(voice).toMatchTextContent(/In a conversation the microphone opens again after each answer/)
    await expect.element(voice).toMatchTextContent(/until you end it, stay quiet or leave the page/)
    await expect
      .element(voice)
      .toMatchTextContent(/It stays open while Folio thinks and answers only when speech is recognised on your device/)
  })

  it('says how long downloaded repositories stay in the browser', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    await expect
      .element(main.getByText(/GitHub repositories you download stay in this browser until you remove them/))
      .toMatchTextContent('deleted when you sign out')
  })

  it('says a shared or uploaded EPUB goes from the device, and the server sends nothing to the e-reader services', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    const sending = main.getByText(/When you share or upload a book’s EPUB/)
    await expect.element(sending).toMatchTextContent('it goes from your device to the app or site you choose')
    await expect.element(sending).toMatchTextContent('Folio’s server sends nothing to Amazon, Kobo, Dropbox or Google.')
  })

  it('says the account keeps whether and when each saved article was archived', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'and whether you archived each saved article, and when, and the summary your AI model wrote of it and the shelves it suggested, if you asked for them), highlights',
      )
  })

  it('says what an article’s summary sends to the reader’s provider, and that it is off until they turn it on', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const summaries = main.getByText(/If you turn on article summaries on the Articles page/)
    await expect
      .element(summaries)
      .toMatchTextContent(
        'the article’s title, site, language and text, and the names of your shelves, go to that provider in the same way, on your own key',
      )
    await expect.element(summaries).toMatchTextContent('It is off until you turn it on.')
  })

  it('says an article goes on a suggested shelf only when pressed, or on shelves there already once filing is on', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    await expect
      .element(main.getByText(/If you turn on article summaries on the Articles page/))
      .toMatchTextContent(
        'An article goes on a suggested shelf only when you press it, or by itself, on shelves you already have, if you turn on filing there. Folio keeps which shelves your model put it on, so you can take it off.',
      )
    await expect
      .element(accountHolds)
      .toMatchTextContent('shelves (and the rules of a smart shelf, and which articles your AI model put on them)')
  })

  it('says what each kind of item on the Organise page sends, only after Start, and how long it is kept', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const organise = main.getByText(/When you press Start on the Organise page/)
    for (const said of [
      'go to that provider in the same way, on your own key',
      'For a book: its title, author, language, description, chapter titles and the first lines of its text (an audiobook’s text isn’t sent, as it has none).',
      'For an article: its title, site and language, with its summary if it has one, or else its description and the first lines of its text.',
      'For a highlight: the passage, your note on it, and the book’s title and author.',
      'The names of your shelves, or the tags you use most, go with them.',
      'Nothing is sent until you press Start, or Continue on a run that stopped.',
      'for 30 days at most, or until you press Clear there or delete the book, the highlight or your account',
      'with the model’s name, your endpoint’s address if you use one, and how far the run got',
      'Your activity log keeps that a request was made, with the model’s name, for a year.',
      'Nothing goes on a shelf or gets a tag until you accept it.',
    ])
      await expect.element(organise).toMatchTextContent(said)
  })

  it('says the text of the reader’s own books is also kept as plain text to search it, and goes with the book', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'Your own books’ text is also kept as plain text, page by page, so you can search it, and it goes with the book.',
      )
  })

  it('says Ask conversations are kept only if the reader chooses, and still that questions aren’t logged', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'your Ask conversations (each question and answer, with the pages, or the times in an audiobook, they link to), if you choose to keep them in Ask',
      )
    /** Plain text in a part, with no role or name of its own to check. */
    const asking = main.getByText(/Folio doesn’t log your questions or prompts\./)
    await expect
      .element(asking)
      .toMatchTextContent(
        'If you turn on keeping your conversations in Ask, Folio keeps them in your account, as said above, until you delete them or turn it off. Otherwise they stay in this browser.',
      )
  })

  it('says the account holds quiz results, and how they are deleted', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'your quiz results from Ask (each question, the answer you picked or wrote, whether it was marked right and by whom, what your AI model said of it, and the chapter it was on, until you delete them in Ask, or delete the book or your account), the study guide you had your AI model write for a book from what you missed (its text, the pages it links to, and the page it goes up to, until you write it again, or delete it, the quiz results, the book or your account)',
      )
  })

  it('says the account holds the pronunciation list, and the browser a copy until sign-out', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'the words you ask read aloud to say differently, and what to say for each, until you delete them',
      )
    /** Plain text in a part, with no role or name of its own to check. */
    await expect
      .element(main.getByText(/Once you’re signed in, this browser keeps a copy of your pronunciation list/))
      .toMatchTextContent('It’s deleted when you sign out.')
  })

  it('says the account holds the listening queue, and until when', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'your listening queue (which books and articles, in which order, until you clear it or delete your account)',
      )
  })

  it('says what the daily review keeps about each highlight it shows, and its picks for the day', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'for the daily review, for each highlight it has shown you, when it was last shown, when it is due again and whether you chose not to see it again, and which highlights it picked for today',
      )
  })

  it('says what reading a note’s handwriting with AI sends and keeps, and that no image is stored', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(accountHolds)
      .toMatchTextContent(
        'the notes you write or draw in Notes (each one’s title, and the pen strokes on each of its pages, never an image, and for a page you had your AI model read, or typed the text of yourself, the text it answered, the model, the text you typed, when, and a fingerprint of the page to see whether it changed)',
      )
    /** Plain text in a part, with no role or name of its own to check. */
    const reading = main.getByText(/When you read a note’s handwriting with AI/)
    await expect
      .element(reading)
      .toMatchTextContent(
        'Folio’s server draws each page as an image and sends it to that provider in the same way, on your own key, as Ask sends passages',
      )
    await expect
      .element(reading)
      .toMatchTextContent(
        'Nothing is sent until you press Read the handwriting, Read again, Summarise, Make flashcards or Ask',
      )
    await expect
      .element(reading)
      .toMatchTextContent(
        'When you ask a question about the note, it sends the question, up to six questions you asked before it with their answers, and the text of the note’s pages. Folio keeps neither the question nor the answer.',
      )
    await expect
      .element(reading)
      .toMatchTextContent('A page’s text can be your own: you can correct it or type it yourself')
    await expect.element(reading).toMatchTextContent('What Folio stores of a note is still never an image')
  })

  it('says a font the reader adds stays in this browser, also after signing out, and never reaches Folio', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect
      .element(main.getByText(/If you add a font of your own in the reading settings/))
      .toHaveTextContent(
        'If you add a font of your own in the reading settings, its file stays in this browser, also after you sign out, until you remove it there. Folio’s server never receives it.',
      )
  })

  it('says how long downloaded audiobooks stay in the browser', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const audiobooks = main.getByText(/Audiobooks you download stay in this browser until you remove them/)
    await expect.element(audiobooks).toMatchTextContent('deleted when you sign out')
    await expect.element(audiobooks).toMatchTextContent('when you delete the audiobook from your account')
  })

  it('says what an access token can read, and until when', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    await expect
      .element(main.getByText(/the access tokens you make for scripts, apps or AI agents/))
      .toMatchTextContent(
        'A token can read your books’ details, your reading progress, highlights, notes and flashcards until it ends or you revoke it',
      )
  })

  it('says what an e-reader key keeps, what it reaches, and until when', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const keys = main.getByText(/the e-reader keys you make/)
    await expect
      .element(keys)
      .toMatchTextContent('with the name you gave each, when it was made and last used, never the key itself')
    await expect
      .element(keys)
      .toMatchTextContent(
        'A key can list your own books and articles and download them as EPUB files, and sync your reading place with KOReader, until you revoke it, it goes 180 days unused, or you change your password or sign out everywhere',
      )
  })

  it('says each EPUB or PDF imported leaves a fingerprint of its file, never the file, and KOReader’s last place', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const fingerprint = main.getByText(/For each EPUB or PDF you import/)
    await expect
      .element(fingerprint)
      .toMatchTextContent(
        'Folio keeps a fingerprint of the file (an MD5 of small samples of it and of its name, as KOReader computes them), never the file',
      )
    await expect
      .element(fingerprint)
      .toMatchTextContent('the last place KOReader sent for the book, with its device id')
    await expect
      .element(fingerprint)
      .toMatchTextContent(
        'your browser sends the fingerprint of its samples and the book’s title, author and ISBN, to check them against your own books; that check keeps nothing',
      )
  })

  it('says what a lookup of a new book sends to which sites, and that a title goes only when the reader turns that on', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const lookup = main.getByText(/When you look up a book’s details/)
    await expect.element(lookup).toMatchTextContent('asks Open Library, and Google Books too if this site is set up')
    await expect.element(lookup).toMatchTextContent('lacks a cover, a description, a year, a publisher or a series')
    const byTitle = main.getByText(/If you turn on looking up new books by title/)
    await expect.element(byTitle).toMatchTextContent('It is off until you do')
    await expect.element(byTitle).toMatchTextContent('its title and author go to Open Library')
    await expect.element(byTitle).toMatchTextContent('the start of its title goes to LibriVox')
    await expect
      .element(byTitle)
      .toMatchTextContent('until you answer or delete the book, so your browser asks no other')
  })

  it('says a free book search sends the words to Project Gutenberg from Folio’s server, and keeps neither them nor the file', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const search = main.getByText(/When you search for a free public-domain book/)
    await expect
      .element(search)
      .toMatchTextContent(
        'Folio’s server sends your search words to Project Gutenberg and fetches the book you choose, so Project Gutenberg sees Folio’s server, not you',
      )
    await expect.element(search).toMatchTextContent('Folio keeps neither the words nor the file')
    await expect.element(search).toMatchTextContent('Your browser reads the file as it reads one you choose')
  })

  it('says an AI agent with a token sees what the API shows and can ask on the reader’s key, until it is revoked', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const tokens = main.getByText(/the access tokens you make for scripts, apps or AI agents/)
    await expect.element(tokens).toMatchTextContent('Folio’s MCP server sees the same')
    await expect.element(tokens).toMatchTextContent('ask questions about a book on your own AI key')
    await expect.element(tokens).toMatchTextContent('Revoking the token ends it')
  })

  it('says what a connected app’s company receives, what Folio keeps of it, and how it ends', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const kept = main.getByText(/the apps you connect by signing in/)
    await expect.element(kept).toMatchTextContent('never its tokens')
    await expect.element(kept).toMatchTextContent('30 days unused')
    const sent = main.getByText(/If you connect an app such as Claude/)
    await expect.element(sent).toMatchTextContent('goes to the company that runs the app')
    await expect.element(sent).toMatchTextContent('that company’s own terms then apply')
    await expect.element(sent).toMatchTextContent('Disconnecting it on your account page stops it')
  })

  it('says what goes to Readwise with a saved token, that its terms then apply, and what removing it does', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const readwise = main.getByText(/If you save a Readwise access token/)
    await expect.element(readwise).toMatchTextContent('your highlights, their notes, and each book’s title and author')
    await expect.element(readwise).toMatchTextContent('Readwise’s own terms then apply')
    await expect.element(readwise).toMatchTextContent('Removing the token stops it')
    await expect.element(readwise).toMatchTextContent('highlights already sent stay in Readwise')
  })

  it('says what a webhook sends, where and when, what Folio keeps of it, and how to stop it', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const webhooks = main.getByText(/If you add a webhook/)
    await expect.element(webhooks).toMatchTextContent('its text, your note and tags')
    await expect.element(webhooks).toMatchTextContent('when you make, change or delete a highlight, or save an article')
    await expect.element(webhooks).toMatchTextContent('tries again for about two days')
    await expect.element(webhooks).toMatchTextContent('for seven days')
    await expect.element(webhooks).toMatchTextContent('Removing the webhook stops it')
  })

  it('says what linking single sign-on keeps, and that the provider’s tokens aren’t kept', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const sso = main.getByText(/If you link single sign-on/)
    await expect
      .element(sso)
      .toMatchTextContent(
        'the provider’s address, the id it gives your account and the email it shared, and when you linked it and last used it',
      )
    await expect.element(sso).toMatchTextContent('never the provider’s tokens')
  })

  it('says what following feeds keeps, until when, and that sites see Folio’s server', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const feeds = main.getByText(/If you follow feeds/)
    await expect.element(feeds).toMatchTextContent('the feeds you follow (their address and title)')
    await expect
      .element(feeds)
      .toMatchTextContent(
        'the posts Folio found in them (title, link, author, a short summary, dates, and whether you saved or dismissed each)',
      )
    await expect.element(feeds).toMatchTextContent('until you unfollow the feed or delete your account')
    await expect.element(feeds).toMatchTextContent('so the site sees Folio’s server, not you')
  })

  it('says what a report of an AI answer sends, who carries it, and what is kept', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const reports = main.getByText(/When you report an answer that AI wrote/)
    await expect
      .element(reports)
      .toMatchTextContent(
        'the answer, the reason you chose, your comment if you wrote one, where in Folio the answer was and the name of the AI model you use',
      )
    await expect.element(reports).toMatchTextContent('It doesn’t include your name, the book or your question')
    await expect.element(reports).toMatchTextContent('Resend carries it')
    await expect.element(reports).toMatchTextContent('Folio doesn’t keep the report')
  })

  it('says the Android app is this site and collects nothing of its own, and what Google Play tells', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    const app = main.getByText(/Folio’s Android app opens this same site/)
    await expect.element(app).toMatchTextContent('collects nothing of its own')
    await expect.element(app).toMatchTextContent('Google Play')
    await expect.element(app).toMatchTextContent('in totals')
  })

  it('links to how to delete an account', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    await expect.element(page.getByTestId('privacy-delete-link')).toHaveAttribute('href', '/delete-account')
  })

  it('says searches and removals for notices are logged with the reason', async () => {
    await mountRoute(PrivacyRoute, '/privacy', { sourceUrl: null })
    /** Plain text in a part, with no role or name of its own to check. */
    await expect
      .element(main.getByText(/each removal with the reason, the book’s title and its owner’s username/))
      .toBeVisible()
  })
})

describe('Delete your account', () => {
  it('has no accessibility problems', async () => {
    await mountRoute(DeleteAccountRoute, '/delete-account', { sourceUrl: SOURCE })
    await expect.element(page.getByTestId('delete-account-title')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('says how, what to do when you can’t sign in, and links both', async () => {
    await mountRoute(DeleteAccountRoute, '/delete-account', { sourceUrl: null })
    await expectMainAndTitle('delete-account-title', 'Delete your Folio account')
    await expectParts(['how', 'locked-out', 'deleted', 'kept', 'part'])
    await expectContactAndNoBilling()
    await expect.element(page.getByTestId('delete-account-link')).toHaveAttribute('href', '/account#delete')
    await expect.element(page.getByTestId('delete-account-reset-link')).toHaveAttribute('href', '/forgot-password')
  })

  it('says what stays, and for how long', async () => {
    await mountRoute(DeleteAccountRoute, '/delete-account', { sourceUrl: null })
    const kept = main.getByRole('region', { name: 'What stays, and for how long' })
    await expect.element(kept).toMatchTextContent('no longer linked to you, until they’re a year old')
    await expect.element(kept).toMatchTextContent('a record of the deletion with your username')
    await expect.element(kept).toMatchTextContent('14 days')
    await expect.element(kept).toMatchTextContent('removed after a legal notice')
    await expect.element(kept).toMatchTextContent('up to eight months')
  })
})

describe('Credits', () => {
  it('has no accessibility problems', async () => {
    await mountRoute(CreditsRoute, '/credits', { sourceUrl: SOURCE })
    await expect.element(page.getByTestId('credits-title')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('links the third-party licences and says Folio’s own code is MIT', async () => {
    await mountRoute(CreditsRoute, '/credits', { sourceUrl: null })
    await expectMainAndTitle('credits-title', 'Credits')
    const licences = page.getByTestId('credits-third-party-licences')
    await expect.element(licences).toHaveRole('link')
    await expect.element(licences).toHaveAccessibleName('third-party-licenses.txt')
    await expect.element(licences).toHaveAttribute('href', '/third-party-licenses.txt')
    /** Plain text in a part, with no role or name of its own to check. */
    await expect.element(main.getByText(/Folio’s own code is open source under the MIT licence/)).toBeVisible()
  })

  it('names Project Gutenberg as the source of the free public-domain books', async () => {
    await mountRoute(CreditsRoute, '/credits', { sourceUrl: null })
    const gutenberg = page.getByTestId('credits-gutenberg')
    await expect.element(gutenberg).toHaveRole('link')
    await expect.element(gutenberg).toHaveAccessibleName('Project Gutenberg')
    await expect.element(gutenberg).toHaveAttribute('href', 'https://www.gutenberg.org')
    await expect.element(main.getByText(/The free public-domain books you can search for/)).toBeVisible()
  })

  it('names the Kokoro-82M voices with their Apache 2.0 licence and kokoro.js', async () => {
    await mountRoute(CreditsRoute, '/credits', { sourceUrl: null })
    const heartLicence = page
      .getByTestId('credits-voice-licence')
      .elements()
      .find((el) => el.getAttribute('data-key') === 'en_US-kokoro-heart')
    expect(heartLicence?.textContent).toBe('Apache 2.0')
    expect(heartLicence?.getAttribute('href')).toBe('https://www.apache.org/licenses/LICENSE-2.0')
    const kokoroJs = page
      .getByTestId('credits-software-licence')
      .elements()
      .find((el) => el.getAttribute('data-key') === 'kokoro.js')
    expect(kokoroJs?.textContent).toBe('Apache-2.0')
    expect(kokoroJs?.getAttribute('href')).toBe('https://www.apache.org/licenses/LICENSE-2.0')
    await expect.element(main.getByText(/ported from kokoro\.js by hexgrad/)).toBeVisible()
  })
})

const EMAIL: SiteContact = { kind: 'email', value: 'notices@example.org' }

/**
 * Each legal page, with each kind of contact and with and without the code linked. The contact is the site's own
 * address and the date is Intl's, so neither is the page's text to translate.
 */
const LEGAL_STATES: [
  string,
  { route: AnyRoute; path: string; contact: SiteContact | null; sourceUrl: string | null },
][] = [
  [
    'Terms, with an email and the code linked',
    { route: TermsRoute, path: '/terms', contact: EMAIL, sourceUrl: SOURCE },
  ],
  [
    'Terms, with a web page and no code linked',
    {
      route: TermsRoute,
      path: '/terms',
      contact: { kind: 'url', value: 'https://example.org/contact' },
      sourceUrl: null,
    },
  ],
  ['Privacy, with an email', { route: PrivacyRoute, path: '/privacy', contact: EMAIL, sourceUrl: SOURCE }],
  ['Privacy, with no contact', { route: PrivacyRoute, path: '/privacy', contact: null, sourceUrl: SOURCE }],
  [
    'Copyright, with an email and the code linked',
    { route: CopyrightRoute, path: '/copyright', contact: EMAIL, sourceUrl: SOURCE },
  ],
  [
    'Copyright, with no contact and no code linked',
    { route: CopyrightRoute, path: '/copyright', contact: null, sourceUrl: null },
  ],
  ['Credits', { route: CreditsRoute, path: '/credits', contact: null, sourceUrl: SOURCE }],
  [
    'Delete your account, with an email',
    { route: DeleteAccountRoute, path: '/delete-account', contact: EMAIL, sourceUrl: SOURCE },
  ],
  [
    'Delete your account, with no contact',
    { route: DeleteAccountRoute, path: '/delete-account', contact: null, sourceUrl: null },
  ],
]

afterEach(() => {
  server.getSiteContact.mockImplementation(async () => EMAIL)
})

async function openLegal(
  locale: TestLocale,
  {
    route,
    path,
    contact,
    sourceUrl,
  }: { route: AnyRoute; path: string; contact: SiteContact | null; sourceUrl: string | null },
) {
  server.getSiteContact.mockImplementation(async () => contact)
  const router = await mountRoute(route, path, { sourceUrl }, { context: { locale } })
  await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
  return router
}

/**
 * What the pages show as it is in every language: the site's name (in capitals as the eyebrow) and its owner's, the
 * contact, and the credits' data (each voice's name, language, dataset and licence, and each piece of software's name
 * and licence), which are names.
 */
const LEGAL_DATA = intlWords(
  'Folio FOLIO Orhun Akkan agenticlibrary app notices example org https contact',
  'third party licenses txt',
  ...FOLIO_VOICES.flatMap((voice) => [
    voice.name,
    voice.dataset.name,
    voice.dataset.by ?? '',
    new Intl.DisplayNames(['en'], { type: 'language' }).of(voice.lang) ?? '',
  ]),
  ...Object.values(BASES).flatMap((base) => [base.name, base.credit ?? '']),
  ...Object.values(LICENCES).map((licence) => licence.name),
  ...ENGINE_SOFTWARE.flatMap((software) => [
    software.name,
    software.licence.name,
    ...software.parts.map((part) => part.name),
  ]),
)

describe('the legal pages’ text', () => {
  it.each(LEGAL_STATES)('reads in English as it did before translation: %s', async (_state, state) => {
    const router = await openLegal('en', state)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(LEGAL_STATES)('leaves no English in the pseudo-locale: %s', async (_state, state) => {
    const router = await openLegal('en-XA', state)
    timesAsIso()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], LEGAL_DATA)).toEqual([])
  })

  it.each(LEGAL_STATES)(
    'marks the lead and body English, with a note in the page’s language: %s',
    async (_s, state) => {
      await openLegal('en-XA', state)
      const note = page.getByTestId('legal-english-note')
      await expect.element(note).toBeVisible()
      expect(untranslatedWords([note.element().textContent ?? ''])).toEqual([])
      /** The wrapper inside the page, not the test page's own <html lang="en">. */
      const body = main.element().querySelector('section')?.closest('[lang]')
      expect(main.element().contains(body ?? null)).toBe(true)
      expect(body?.getAttribute('lang')).toBe('en')
      const lead = note.element().nextElementSibling
      expect(lead?.getAttribute('lang')).toBe('en')
    },
  )

  it('shows no note on an English page', async () => {
    await openLegal('en', LEGAL_STATES[0]?.[1] ?? { route: TermsRoute, path: '/terms', contact: null, sourceUrl: null })
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(document.querySelector('[data-testid="legal-english-note"]')).toBeNull()
  })

  it.each(LEGAL_STATES)('keeps the body in English on a German page, with a note in German: %s', async (_s, state) => {
    await openLegal('en', state)
    const english = [...document.querySelectorAll('main [lang="en"]')].map((part) => part.textContent)
    document.body.replaceChildren()
    await openLegal('de', state)
    const german = [...document.querySelectorAll('main [lang="en"]')].map((part) => part.textContent)
    expect(german).toEqual(english)
    await expect.element(page.getByTestId('legal-english-note')).toBeVisible()
  })
})
