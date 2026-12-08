import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { LookupCard } from '~/client/features/lookup/LookupCard'
import {
  NO_ENTRY_HINT,
  noEntryText,
  SIGNED_OUT_TEXT,
  translatedByText,
  translatePrivacyText,
  wordNotice,
} from '~/client/features/lookup/lookup-messages'
import { LOOKUP_PREFS_KEY } from '~/client/features/lookup/lookup-prefs'
import { type LookupTarget, type Setup, useLookup } from '~/client/features/lookup/use-lookup'
import { isObject } from '~/shared/lib/json-shape'
import type {
  DictionaryEntry,
  TranslateAnswer,
  TranslateErrorCode,
  WikipediaSummary,
  WordAnswer,
  WordErrorCode,
} from '~/shared/lookup/contract'
import type { WordView } from '~/shared/vocabulary/contract'
import type { ErrorAnswer } from '../../../../support/client/answers'
import { mountAt } from '../../../../support/client/router'

/** Which model and key the reader has, as the server function reports it. The card asks for it when it first opens. */
const setupMock = vi.hoisted(() => ({ getAskSetup: vi.fn<() => Promise<Setup>>() }))

vi.mock('~/server/account-functions', () => ({ getAskSetup: setupMock.getAskSetup }))

const BOOK = 'essays'
const HREF = '/read/essays/history/2'
const WORD_URL = '/account/lookup/word'
const TRANSLATE_URL = '/account/lookup/translate'
const SAVE_URL = '/account/vocabulary/new'
const WORD_ID = '6f1c0000-0000-4000-8000-00000000000b'
const REMOVE_URL = `/account/vocabulary/${WORD_ID}`
/** The page the card was opened on, as the Reader works it out from the target's path. */
const POSITION = { chapter: 'history', page: 2 }

const CLAUDE: Setup = {
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, compatible: false },
  model: 'claude-opus-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: true,
  keepAskHistory: false,
}

const CONTEXT = 'It was pure serendipity that we met.'
const TERM: Omit<LookupTarget, 'rect'> = {
  kind: 'term',
  text: 'serendipity',
  term: 'serendipity',
  context: CONTEXT,
  path: HREF,
}
const PASSAGE_TEXT =
  'There is one mind common to all individual men. Every man is an inlet to the same and to all of the same. ' +
  'He that is once admitted to the right of reason is made a freeman of the whole estate. What Plato has thought, ' +
  'he may think; what a saint has felt, he may feel; what at any time has befallen any man, he can understand.'
const PASSAGE: Omit<LookupTarget, 'rect'> = {
  kind: 'passage',
  text: PASSAGE_TEXT,
  term: null,
  context: null,
  path: HREF,
}
/** A word whose dictionary entry points to another, its lemma “run”. */
const RAN: Omit<LookupTarget, 'rect'> = { kind: 'term', text: 'ran', term: 'ran', context: 'He ran home.', path: HREF }

const DICTIONARY: DictionaryEntry = {
  state: 'found',
  source: 'dictionary',
  term: 'serendipity',
  language: 'en',
  languageName: 'English',
  otherLanguage: false,
  senses: [{ partOfSpeech: 'Noun', definitions: [{ text: 'A happy accident.' }, { text: 'Luck in finding things.' }] }],
  url: 'https://en.wiktionary.org/wiki/serendipity',
}
const WIKIPEDIA: WikipediaSummary = {
  state: 'found',
  source: 'wikipedia',
  title: 'Serendipity',
  description: 'Unplanned fortunate discovery',
  extract: 'Serendipity is an unplanned fortunate discovery.',
  url: 'https://en.wikipedia.org/wiki/Serendipity',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
/** The word route's answers, typed by its contract so a renamed code or field fails the typecheck. */
const wordJson = (status: number, body: WordAnswer | ErrorAnswer<WordErrorCode>) => json(status, body)
/** The translate route's answers, typed the same way. */
const translateJson = (status: number, body: TranslateAnswer | ErrorAnswer<TranslateErrorCode>) => json(status, body)

type Sent = Record<string, unknown>
type Reply = (request: Sent) => Response | Promise<Response>

const wordReply: Reply = (request) => wordJson(200, request.source === 'wikipedia' ? WIKIPEDIA : DICTIONARY)
const translateReply: Reply = () => translateJson(200, { translation: 'sérendipité', model: 'claude-opus-5-5' })
const SAVED_WORD: WordView = {
  id: WORD_ID,
  term: 'serendipity',
  lemma: null,
  language: 'en',
  sentence: CONTEXT,
  definition: 'Noun: A happy accident.; Luck in finding things.',
  source: { pageHref: HREF, label: 'Ch. 1 · p. 2' },
  cardId: null,
  lookups: 1,
  createdAt: '2026-12-02T10:00:00.000Z',
}
const saveReply: Reply = () => json(201, { word: SAVED_WORD, existed: false })
const removeReply: Reply = () => json(200, { deleted: true })
/** How the stand-in server answers each route; a test swaps one to answer otherwise. */
const replies: { word: Reply; translate: Reply; save: Reply; remove: Reply } = {
  word: wordReply,
  translate: translateReply,
  save: saveReply,
  remove: removeReply,
}
/** The word route's answers for “ran”, whose definition names its lemma, and for “run”, defined as `runDefinition`. */
function ranAndRun(runDefinition: string): Reply {
  return (request) =>
    wordJson(
      200,
      request.term === 'run'
        ? { ...DICTIONARY, term: 'run', senses: [{ partOfSpeech: 'Verb', definitions: [{ text: runDefinition }] }] }
        : {
            ...DICTIONARY,
            term: 'ran',
            senses: [{ partOfSpeech: 'Verb', definitions: [{ text: 'simple past of run', lemma: 'run' }] }],
          },
    )
}

function sentBody(init: RequestInit | undefined): Sent {
  const parsed: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
  return isObject(parsed) ? parsed : {}
}

let fetchSpy: MockInstance<typeof fetch>

/** The bodies sent to one lookup route, in order. */
const sentTo = (url: string) => fetchSpy.mock.calls.filter(([input]) => input === url).map(([, init]) => sentBody(init))

beforeEach(() => {
  const forget = () => localStorage.removeItem(LOOKUP_PREFS_KEY)
  forget()
  setupMock.getAskSetup.mockResolvedValue(CLAUDE)
  /**
   * A browser with no built-in translator, as every browser but Chrome on desktop. The test Chromium has one, whose
   * answer depends on what it has downloaded, so a test that needs one stubs its own.
   */
  vi.stubGlobal('Translator', undefined)
  replies.word = wordReply
  replies.translate = translateReply
  replies.save = saveReply
  replies.remove = removeReply
  /** A reader whose browser speaks the book's language, so Translate starts with no language chosen. */
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-GB'])
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (input === WORD_URL) return replies.word(sentBody(init))
    if (input === TRANSLATE_URL) return replies.translate(sentBody(init))
    if (input === SAVE_URL) return replies.save(sentBody(init))
    if (input === REMOVE_URL) return replies.remove(sentBody(init))
    throw new Error(`No answer was set up for ${String(input)}`)
  })
  return forget
})

function Harness({
  target,
  signedIn,
  desktop,
  explainDisabled,
  onExplain,
}: {
  target: Omit<LookupTarget, 'rect'>
  signedIn: boolean
  desktop: boolean
  explainDisabled: boolean
  onExplain: (term: string, quote: string) => void
}) {
  const lookup = useLookup({ book: BOOK, lang: 'en', signedIn })
  return (
    <ToastProvider>
      <main id="reader-content" tabIndex={-1}>
        <button
          type="button"
          onClick={(e) => lookup.open({ ...target, rect: e.currentTarget.getBoundingClientRect() }, POSITION)}
        >
          Look up
        </button>
      </main>
      <LookupCard
        lookup={lookup}
        signedIn={signedIn}
        bookLang="en"
        tone="default"
        desktop={desktop}
        currentHref={HREF}
        explainDisabled={explainDisabled}
        onExplain={onExplain}
      />
    </ToastProvider>
  )
}

const readerPage = page.getByRole('main')
const card = (name: string) => page.getByRole('dialog', { name })
const wordCard = card('serendipity')
const tab = (name: string) => wordCard.getByRole('tab', { name })
const panel = page.getByRole('tabpanel')
const notice = page.getByTestId('lookup-notice')
const retry = page.getByRole('button', { name: 'Retry' })

async function openCard({
  target = TERM,
  signedIn = true,
  desktop = true,
  explainDisabled = false,
}: {
  target?: Omit<LookupTarget, 'rect'>
  signedIn?: boolean
  desktop?: boolean
  explainDisabled?: boolean
} = {}) {
  const onExplain = vi.fn<(term: string, quote: string) => void>()
  await mountAt(
    HREF,
    <Harness
      target={target}
      signedIn={signedIn}
      desktop={desktop}
      explainDisabled={explainDisabled}
      onExplain={onExplain}
    />,
    { viewer: signedIn ? { username: 'reader' } : null },
  )
  await page.getByRole('button', { name: 'Look up' }).click()
  return onExplain
}

interface CreateOptions {
  sourceLanguage: string
  targetLanguage: string
  monitor?: (monitor: EventTarget) => void
}

/**
 * The browser's built-in translator, standing in for Chrome's: it answers `availability` for every pair, and a
 * translator it makes marks each text with its target language. When making one it reports `progress`, then waits for
 * `downloaded` before it is ready.
 */
function deviceTranslator(
  availability: 'available' | 'downloadable' | 'unavailable',
  { progress = [], downloaded }: { progress?: number[]; downloaded?: Promise<void> } = {},
) {
  const create = vi.fn(async ({ targetLanguage, monitor }: CreateOptions) => {
    const events = new EventTarget()
    monitor?.(events)
    for (const loaded of progress) events.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded }))
    await downloaded
    return { translate: async (text: string) => `[${targetLanguage}] ${text}` }
  })
  const translator = { availability: vi.fn(async () => availability), create }
  vi.stubGlobal('Translator', translator)
  return translator
}

const NO_KEY: Setup = { ...CLAUDE, hasKey: false, keys: { anthropic: false, openai: false, compatible: false } }
const DEVICE_CREDIT = 'Translated on this device by your browser.'
const DEVICE_PRIVACY = 'The text is translated on this device. It isn’t sent anywhere.'

/** The notice is a status region with no name; its message is plain text inside it. */
async function expectNotice(text: string) {
  await expect.element(notice).toHaveRole('status')
  await expect.element(notice.getByText(text)).toBeVisible()
}

describe('LookupCard', () => {
  it('opens on the Dictionary tab, focused on the word, and shows its senses', async () => {
    const pending = Promise.withResolvers<Response>()
    replies.word = () => pending.promise
    await openCard()

    await expect.element(wordCard).toBeVisible()
    const title = wordCard.getByRole('heading', { name: 'serendipity' })
    await expect.element(title).toHaveFocus()
    await expect.element(title).toHaveAttribute('lang', 'en')
    await expect.element(wordCard.getByRole('tablist')).toBeVisible()
    await expect.element(tab('Dictionary')).toHaveAttribute('aria-selected', 'true')
    await expect.element(tab('Wikipedia')).toHaveAttribute('aria-selected', 'false')
    /** The loading line is plain text in the panel. */
    await expect.element(panel.getByText('Looking it up…')).toBeVisible()
    expect(sentTo(WORD_URL)).toEqual([{ book: BOOK, term: 'serendipity', source: 'dictionary' }])

    pending.resolve(wordJson(200, DICTIONARY))
    await expect.element(panel.getByRole('heading', { name: 'Noun', level: 3 })).toBeVisible()
    const senses = panel.getByRole('listitem')
    await expect.element(senses.nth(0)).toHaveTextContent('A happy accident.')
    await expect.element(senses.nth(1)).toHaveTextContent('Luck in finding things.')
    const open = panel.getByRole('link', { name: 'Open in Wiktionary' })
    await expect.element(open).toHaveAttribute('href', DICTIONARY.url)
    await expect.element(open).toHaveAttribute('target', '_blank')
    /** The credit is plain text beside the link. */
    await expect.element(panel.getByText('From Wiktionary · CC BY-SA')).toBeVisible()
    await expect.element(wordCard.getByRole('button', { name: 'Explain in context' })).toBeEnabled()
    await expect.element(wordCard.getByText('Uses Ask with your Anthropic key.')).toBeVisible()
  })

  it('shows Wikipedia’s summary on its tab, loading each source once', async () => {
    await openCard()
    await expect.element(panel.getByRole('heading', { name: 'Noun' })).toBeVisible()
    await tab('Wikipedia').click()
    await expect.element(tab('Wikipedia')).toHaveAttribute('aria-selected', 'true')
    await expect.element(panel.getByRole('heading', { name: 'Serendipity', level: 3 })).toBeVisible()
    /** The description and extract are plain text under the title. */
    await expect.element(panel.getByText('Unplanned fortunate discovery')).toBeVisible()
    await expect.element(panel.getByText(WIKIPEDIA.extract)).toBeVisible()
    await expect.element(panel.getByRole('link', { name: 'Read on Wikipedia' })).toHaveAttribute('href', WIKIPEDIA.url)

    await tab('Dictionary').click()
    await expect.element(panel.getByRole('heading', { name: 'Noun' })).toBeVisible()
    expect(sentTo(WORD_URL).map((request) => request.source)).toEqual(['dictionary', 'wikipedia'])
  })

  it('translates into the language chosen, remembers it, and copies the translation', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await openCard()
    await tab('Translate').click()
    const language = panel.getByRole('combobox', { name: 'Translate to' })
    await expect.element(language).toHaveValue('')
    /** The prompt and privacy note are plain text in the panel. */
    await expect.element(panel.getByText('Choose a language to translate into.')).toBeVisible()
    await expect.element(panel.getByText(translatePrivacyText('anthropic'))).toBeVisible()
    expect(sentTo(TRANSLATE_URL)).toEqual([])

    await language.selectOptions('fr')
    await expect.element(panel.getByText('sérendipité')).toBeVisible()
    await expect.element(panel.getByText(translatedByText('Claude Opus 5.5', 'anthropic'))).toBeVisible()
    expect(sentTo(TRANSLATE_URL)).toEqual([{ book: BOOK, text: 'serendipity', context: CONTEXT, to: 'fr' }])
    expect(localStorage.getItem(LOOKUP_PREFS_KEY)).toBe(JSON.stringify({ to: 'fr' }))
    await expect.element(language.getByRole('option', { name: 'Choose a language' })).not.toBeInTheDocument()

    await panel.getByRole('button', { name: 'Copy' }).click()
    expect(write).toHaveBeenCalledWith('sérendipité')
    const toast = page.getByTestId('toast')
    await expect.element(toast).toHaveRole('status')
    await expect.element(toast).toHaveTextContent('Copied')
  })

  it('translates at once into the reader’s own language when it differs from the book’s', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['fr-FR', 'en'])
    await openCard()
    await tab('Translate').click()
    await expect.element(panel.getByRole('combobox', { name: 'Translate to' })).toHaveValue('fr')
    await expect.element(panel.getByText('sérendipité')).toBeVisible()
  })

  it('looks up the word a definition points to', async () => {
    replies.word = ranAndRun('To move fast.')
    await openCard({ target: RAN })
    const lemma = card('ran').getByRole('button', { name: 'Look up “run”' })
    await expect.element(lemma).toBeVisible()
    await lemma.click()
    await expect.element(card('run').getByRole('heading', { name: 'run', level: 2 })).toBeVisible()
    /** The definition is plain text in its list item. */
    await expect.element(panel.getByText('To move fast.')).toBeVisible()
    expect(sentTo(WORD_URL).map((request) => request.term)).toEqual(['ran', 'run'])
  })

  it('says the dictionary has no entry, and points to the other tabs', async () => {
    replies.word = () => wordJson(200, { state: 'not-found' })
    await openCard()
    /** The not-found lines are plain text in the panel. */
    await expect.element(panel.getByText(noEntryText('serendipity'))).toBeVisible()
    await expect.element(panel.getByText(NO_ENTRY_HINT)).toBeVisible()
  })

  it('offers a Wikipedia search when there is no article', async () => {
    const searchUrl = 'https://en.wikipedia.org/w/index.php?search=serendipity'
    replies.word = () => wordJson(200, { state: 'not-found', searchUrl })
    await openCard()
    await tab('Wikipedia').click()
    /** The not-found line is plain text in the panel. */
    await expect.element(panel.getByText('Wikipedia has no article called “serendipity”.')).toBeVisible()
    await expect.element(panel.getByRole('link', { name: 'Search Wikipedia' })).toHaveAttribute('href', searchUrl)
  })

  it('links to Wikipedia’s choices when the title is ambiguous', async () => {
    replies.word = () => wordJson(200, { state: 'ambiguous', title: 'Run', url: 'https://en.wikipedia.org/wiki/Run' })
    await openCard({ target: { kind: 'term', text: 'run', term: 'run', context: null, path: HREF } })
    await card('run').getByRole('tab', { name: 'Wikipedia' }).click()
    /** The ambiguous line is plain text in the panel. */
    await expect.element(panel.getByText('“Run” can mean several things on Wikipedia.')).toBeVisible()
    await expect
      .element(panel.getByRole('link', { name: 'See the choices on Wikipedia' }))
      .toHaveAttribute('href', 'https://en.wikipedia.org/wiki/Run')
  })

  describe('errors', () => {
    it('says the dictionary is busy, and Retry looks the word up again', async () => {
      replies.word = () => wordJson(503, { error: 'busy' })
      await openCard()
      await expectNotice(wordNotice('dictionary', 'busy').text)
      replies.word = wordReply
      await retry.click()
      await expect.element(panel.getByRole('heading', { name: 'Noun' })).toBeVisible()
      expect(sentTo(WORD_URL)).toHaveLength(2)
    })

    it('says a lookup that never arrived couldn’t reach the source', async () => {
      replies.word = () => Promise.reject(new TypeError('Failed to fetch'))
      await openCard()
      await expectNotice('Couldn’t reach Wiktionary.')
      await expect.element(retry).toBeVisible()
    })

    it('says the hourly limit is reached and when to try again, with no Retry', async () => {
      const retryAt = '2026-11-26T15:30:00.000Z'
      replies.word = () => wordJson(429, { error: 'rate', retryAt })
      await openCard()
      await expectNotice(wordNotice('dictionary', 'rate', new Date(retryAt)).text)
      await expect.element(retry).not.toBeInTheDocument()
    })

    it('asks for a key before translating, naming the model’s provider', async () => {
      setupMock.getAskSetup.mockResolvedValue({ ...CLAUDE, model: 'gpt-6-luna', provider: 'openai', hasKey: false })
      await openCard()
      await tab('Translate').click()
      await expect.element(panel.getByText('Translating uses your own OpenAI key.')).toBeVisible()
      await expect.element(panel.getByRole('link', { name: 'Add a key' })).toHaveAttribute('href', '/account/api-keys')
      await expect.element(wordCard.getByText('Uses Ask with your OpenAI key.')).toBeVisible()
      expect(sentTo(TRANSLATE_URL)).toEqual([])
    })

    it('points to the API keys page when the key is rejected', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      replies.translate = () => translateJson(401, { error: 'key_rejected' })
      await openCard()
      await tab('Translate').click()
      await expect.element(notice).toHaveRole('status')
      await expect.element(notice).toHaveTextContent('Anthropic rejected your key. Check it on the API keys page.')
      await expect
        .element(notice.getByRole('link', { name: 'API keys page' }))
        .toHaveAttribute('href', '/account/api-keys')
      await expect.element(retry).not.toBeInTheDocument()
    })

    it('says when a translation is refused or the account needs credit, with no Retry', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      replies.translate = () => translateJson(422, { error: 'refused' })
      await openCard()
      await tab('Translate').click()
      await expectNotice('Claude didn’t translate this.')
      await expect.element(retry).not.toBeInTheDocument()

      replies.translate = () => translateJson(402, { error: 'billing' })
      await panel.getByRole('combobox', { name: 'Translate to' }).selectOptions('es')
      await expectNotice('Your Anthropic account needs credit.')
    })

    it('says a translation failed, and Retry asks again', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      replies.translate = () => translateJson(500, { error: 'failed' })
      await openCard()
      await tab('Translate').click()
      await expectNotice('Couldn’t translate that.')
      replies.translate = translateReply
      await retry.click()
      await expect.element(panel.getByText('sérendipité')).toBeVisible()
    })
  })

  describe('saving the word', () => {
    const saved = page.getByTestId('lookup-word-saved')
    /** The line's words are a status, beside the Remove button. */
    const said = saved.getByRole('status')

    it('saves a found word with its sentence and page, says so, and Remove deletes it', async () => {
      await openCard()
      await expect.element(panel.getByRole('heading', { name: 'Noun' })).toBeVisible()
      await expect.element(said).toHaveTextContent('Saved to your words')
      expect(sentTo(SAVE_URL)).toEqual([
        {
          book: BOOK,
          term: 'serendipity',
          position: POSITION,
          sentence: CONTEXT,
          language: 'en',
          definition: 'Noun: A happy accident.; Luck in finding things.',
        },
      ])

      await saved.getByRole('button', { name: 'Remove' }).click()
      await expect.element(said).toHaveTextContent('Removed from your words.')
      await expect.element(saved.getByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
      expect(sentTo(REMOVE_URL)).toEqual([{ delete: true }])
    })

    it('keeps the word and says so when Remove fails', async () => {
      replies.remove = () => json(500, { error: 'failed' })
      await openCard()
      await saved.getByRole('button', { name: 'Remove' }).click()
      await expect.element(page.getByTestId('toast')).toHaveTextContent('Couldn’t remove the word')
      await expect.element(said).toHaveTextContent('Saved to your words')
    })

    it('shows the definition and no saved line when saving fails', async () => {
      replies.save = () => json(500, { error: 'failed' })
      await openCard()
      await expect.element(panel.getByText('A happy accident.')).toBeVisible()
      await vi.waitFor(() => expect(sentTo(SAVE_URL)).toHaveLength(1))
      await expect.element(saved).not.toBeInTheDocument()
    })

    it('shows no saved line under the lemma the reader opens next', async () => {
      replies.word = ranAndRun('To move.')
      await openCard({ target: RAN })
      await expect.element(saved).toBeVisible()
      await card('ran').getByRole('button', { name: 'Look up “run”' }).click()
      await expect.element(panel.getByText('To move.')).toBeVisible()
      await expect.element(saved).not.toBeInTheDocument()
      expect(sentTo(SAVE_URL).map((request) => [request.term, request.lemma])).toEqual([['ran', 'run']])
    })

    it('saves nothing from Wikipedia', async () => {
      replies.word = (request) => wordJson(200, request.source === 'wikipedia' ? WIKIPEDIA : { state: 'not-found' })
      await openCard()
      await tab('Wikipedia').click()
      await expect.element(panel.getByText(WIKIPEDIA.extract)).toBeVisible()
      await expect.element(saved).not.toBeInTheDocument()
      expect(sentTo(SAVE_URL)).toEqual([])
    })

    it('saves nothing from a passage it translates', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      await openCard({ target: PASSAGE })
      await expect.element(card('Translate passage').getByText('sérendipité')).toBeVisible()
      expect(sentTo(SAVE_URL)).toEqual([])
    })
  })

  it('asks a signed-out reader to sign in on every tab, and looks nothing up', async () => {
    await openCard({ signedIn: false })
    for (const name of ['Dictionary', 'Wikipedia', 'Translate']) {
      await tab(name).click()
      await expect.element(panel.getByText(SIGNED_OUT_TEXT)).toBeVisible()
      await expect
        .element(panel.getByRole('link', { name: 'Sign in' }))
        .toHaveAttribute('href', `/login?next=${encodeURIComponent(HREF)}`)
    }
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(setupMock.getAskSetup).not.toHaveBeenCalled()
  })

  it('opens a passage on Translate, with the passage folded until Show more', async () => {
    localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
    replies.translate = () => translateJson(200, { translation: 'Es gibt einen Geist.', model: 'claude-opus-5-5' })
    await openCard({ target: PASSAGE })
    const passageCard = card('Translate passage')
    await expect.element(passageCard).toBeVisible()
    await expect.element(passageCard.getByRole('heading', { name: 'Translate passage' })).toHaveFocus()
    await expect.element(passageCard.getByRole('tablist')).not.toBeInTheDocument()
    await expect.element(passageCard.getByRole('button', { name: 'Explain in context' })).not.toBeInTheDocument()
    /** The passage is a blockquote, which has no accessible name. */
    const passage = passageCard.getByText(PASSAGE_TEXT)
    await expect.element(passage).toHaveClass('line-clamp-4')

    const more = passageCard.getByRole('button', { name: 'Show more' })
    await more.click()
    await expect.element(passage).not.toHaveClass('line-clamp-4')
    await passageCard.getByRole('button', { name: 'Show less' }).click()
    await expect.element(passage).toHaveClass('line-clamp-4')

    await expect.element(passageCard.getByText('Es gibt einen Geist.')).toBeVisible()
    expect(sentTo(TRANSLATE_URL)).toEqual([{ book: BOOK, text: PASSAGE_TEXT, to: 'de' }])
  })

  describe('a passage of several paragraphs', () => {
    const PARAGRAPHS = 'There is one mind common to all individual men.\n\nEvery man is an inlet to the same.'
    const TWO_PARAGRAPHS: Omit<LookupTarget, 'rect'> = { ...PASSAGE, text: PARAGRAPHS }
    const passageCard = card('Translate passage')
    const pairs = passageCard.getByTestId('lookup-translation-pair')

    it('shows each original paragraph above its translation, without the folded passage', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      replies.translate = () =>
        translateJson(200, {
          translation: 'Es gibt einen Geist für alle.\n\nJeder Mensch ist ein Zugang.',
          model: 'claude-opus-5-5',
        })
      await openCard({ target: TWO_PARAGRAPHS })
      await expect.element(pairs.nth(1)).toBeVisible()
      expect(pairs.all()).toHaveLength(2)
      const first = pairs.nth(0).getByText('There is one mind common to all individual men.')
      await expect.element(first).toHaveAttribute('lang', 'en')
      await expect.element(pairs.nth(0).getByText('Es gibt einen Geist für alle.')).toHaveAttribute('lang', 'de')
      await expect.element(pairs.nth(1).getByText('Every man is an inlet to the same.')).toBeVisible()
      await expect.element(pairs.nth(1).getByText('Jeder Mensch ist ein Zugang.')).toBeVisible()
      await expect.element(passageCard.getByRole('button', { name: 'Show more' })).not.toBeInTheDocument()
    })

    it('pairs the device’s translation, which keeps the paragraphs in step', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      setupMock.getAskSetup.mockResolvedValue(NO_KEY)
      deviceTranslator('available')
      await openCard({ target: TWO_PARAGRAPHS })
      await expect.element(pairs.nth(1).getByText('[de] Every man is an inlet to the same.')).toBeVisible()
      expect(pairs.all()).toHaveLength(2)
    })

    it('shows the passage folded and the translation whole when the paragraphs don’t line up', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      replies.translate = () =>
        translateJson(200, { translation: 'Es gibt einen Geist, und jeder ist ein Zugang.', model: 'claude-opus-5-5' })
      await openCard({ target: TWO_PARAGRAPHS })
      await expect.element(passageCard.getByText('Es gibt einen Geist, und jeder ist ein Zugang.')).toBeVisible()
      await expect.element(pairs).not.toBeInTheDocument()
      await expect.element(passageCard.getByRole('button', { name: 'Show more' })).toBeVisible()
    })
  })

  it('hands the word and its sentence to Explain in context', async () => {
    const onExplain = await openCard()
    await wordCard.getByRole('button', { name: 'Explain in context' }).click()
    expect(onExplain).toHaveBeenCalledWith('serendipity', CONTEXT)
  })

  it('turns Explain in context off while an answer is coming, and says why', async () => {
    const onExplain = await openCard({ explainDisabled: true })
    const explain = wordCard.getByRole('button', { name: 'Explain in context' })
    await expect.element(explain).toBeDisabled()
    await expect.element(explain).toHaveAccessibleDescription('Wait for the current answer to finish')
    expect(onExplain).not.toHaveBeenCalled()
  })

  describe('translating on this device', () => {
    const passageCard = card('Translate passage')
    const engines = page.getByRole('radiogroup', { name: 'Translate with' })

    it('translates a passage on the device for a reader without a key, and posts nothing to Folio', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      setupMock.getAskSetup.mockResolvedValue(NO_KEY)
      const translator = deviceTranslator('available')
      await openCard({ target: PASSAGE })
      await expect.element(passageCard.getByText(`[de] ${PASSAGE_TEXT}`)).toBeVisible()
      /** The credit and privacy lines are plain text in the panel. */
      await expect.element(passageCard.getByText(DEVICE_CREDIT)).toBeVisible()
      await expect.element(passageCard.getByText(DEVICE_PRIVACY)).toBeVisible()
      await expect.element(engines).not.toBeInTheDocument()
      await expect.element(passageCard.getByRole('link', { name: 'Add a key' })).not.toBeInTheDocument()
      expect(translator.availability).toHaveBeenCalledWith({ sourceLanguage: 'en', targetLanguage: 'de' })
      expect(translator.create).toHaveBeenCalledWith(
        expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'de' }),
      )
      expect(sentTo(TRANSLATE_URL)).toEqual([])
    })

    it('translates a word on its Translate tab on the device', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'fr' }))
      setupMock.getAskSetup.mockResolvedValue(NO_KEY)
      deviceTranslator('available')
      await openCard()
      await tab('Translate').click()
      await expect.element(panel.getByText('[fr] serendipity')).toBeVisible()
      expect(sentTo(TRANSLATE_URL)).toEqual([])
    })

    it('downloads the model only when tapped, showing its progress, then translates', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      setupMock.getAskSetup.mockResolvedValue(NO_KEY)
      const download = Promise.withResolvers<void>()
      const translator = deviceTranslator('downloadable', { progress: [0, 0.4], downloaded: download.promise })
      await openCard({ target: PASSAGE })
      /** The way to a key stays, with a line saying the device needs none. */
      await expect.element(passageCard.getByText('Translating uses your own Anthropic key.')).toBeVisible()
      await expect.element(passageCard.getByText('Or translate on this device, without a key.')).toBeVisible()
      await expect.element(passageCard.getByRole('link', { name: 'Add a key' })).toBeVisible()
      await expect
        .element(passageCard.getByText('Your browser needs to download its German translation model once.'))
        .toBeVisible()
      expect(translator.create).not.toHaveBeenCalled()

      await passageCard.getByRole('button', { name: 'Download and translate' }).click()
      /** The tapped button goes, so focus moves to the progress line in its place rather than falling to the page. */
      await expect.element(passageCard.getByText('Downloading… 40%')).toHaveFocus()
      await expect.element(passageCard.getByRole('button', { name: 'Download and translate' })).not.toBeInTheDocument()
      download.resolve()
      await expect.element(passageCard.getByText(`[de] ${PASSAGE_TEXT}`)).toBeVisible()
      await expect.element(passageCard.getByText(DEVICE_CREDIT)).toBeVisible()
      expect(translator.create).toHaveBeenCalledOnce()
      expect(sentTo(TRANSLATE_URL)).toEqual([])
    })

    it('says the device couldn’t translate, and Retry tries again', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      setupMock.getAskSetup.mockResolvedValue(NO_KEY)
      const translator = deviceTranslator('available')
      translator.create.mockRejectedValueOnce(new DOMException('No model', 'NotSupportedError'))
      await openCard({ target: PASSAGE })
      await expectNotice('Your browser couldn’t translate that.')
      await retry.click()
      await expect.element(passageCard.getByText(`[de] ${PASSAGE_TEXT}`)).toBeVisible()
    })

    it('lets a reader with a key choose this device, and remembers the choice', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      replies.translate = () => translateJson(200, { translation: 'Es gibt einen Geist.', model: 'claude-opus-5-5' })
      deviceTranslator('available')
      await openCard({ target: PASSAGE })
      const key = engines.getByRole('radio', { name: 'Your key (Claude Opus 5.5)' })
      const device = engines.getByRole('radio', { name: 'This device' })
      await expect.element(key).toBeChecked()
      await expect.element(passageCard.getByText('Es gibt einen Geist.')).toBeVisible()
      await expect.element(passageCard.getByText(translatePrivacyText('anthropic'))).toBeVisible()

      await device.click()
      await expect.element(device).toBeChecked()
      await expect.element(passageCard.getByText(`[de] ${PASSAGE_TEXT}`)).toBeVisible()
      await expect.element(passageCard.getByText(DEVICE_CREDIT)).toBeVisible()
      await expect.element(passageCard.getByText(DEVICE_PRIVACY)).toBeVisible()
      expect(localStorage.getItem(LOOKUP_PREFS_KEY)).toBe(JSON.stringify({ engine: 'device', to: 'de' }))

      await userEvent.keyboard('{Escape}')
      await expect.element(passageCard).not.toBeInTheDocument()
      await page.getByRole('button', { name: 'Look up' }).click()
      await expect.element(engines.getByRole('radio', { name: 'This device' })).toBeChecked()
      expect(sentTo(TRANSLATE_URL)).toHaveLength(1)

      await engines.getByRole('radio', { name: 'Your key (Claude Opus 5.5)' }).click()
      await expect.element(passageCard.getByText('Es gibt einen Geist.')).toBeVisible()
      expect(localStorage.getItem(LOOKUP_PREFS_KEY)).toBe(JSON.stringify({ engine: 'key', to: 'de' }))
    })

    it('keeps a reader’s choice of this device where it can’t translate the pair, sending nothing until they choose their key', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de', engine: 'device' }))
      replies.translate = () => translateJson(200, { translation: 'Es gibt einen Geist.', model: 'claude-opus-5-5' })
      deviceTranslator('unavailable')
      await openCard({ target: PASSAGE })
      await expectNotice('Your browser can’t translate English into German on this device.')
      await expect.element(retry).not.toBeInTheDocument()
      await expect.element(engines.getByRole('radio', { name: 'This device' })).toBeChecked()
      await expect.element(passageCard.getByText(DEVICE_PRIVACY)).toBeVisible()
      expect(sentTo(TRANSLATE_URL)).toEqual([])

      await engines.getByRole('radio', { name: 'Your key (Claude Opus 5.5)' }).click()
      await expect.element(passageCard.getByText('Es gibt einen Geist.')).toBeVisible()
      expect(sentTo(TRANSLATE_URL)).toHaveLength(1)
    })

    it('names the reader’s endpoint and its model in the choice', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de', engine: 'device' }))
      setupMock.getAskSetup.mockResolvedValue({
        ...CLAUDE,
        keys: { anthropic: false, openai: false, compatible: true },
        model: 'compatible',
        endpointModel: 'llama-4-scout',
        provider: 'compatible',
      })
      deviceTranslator('available')
      await openCard({ target: PASSAGE })
      await expect.element(engines.getByRole('radio', { name: 'Your endpoint (llama-4-scout)' })).not.toBeChecked()
      await expect.element(engines.getByRole('radio', { name: 'This device' })).toBeChecked()
      await expect.element(passageCard.getByText(`[de] ${PASSAGE_TEXT}`)).toBeVisible()
      expect(sentTo(TRANSLATE_URL)).toEqual([])
    })

    it('asks for a key as before, offering no choice, where the device can’t translate the pair', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      setupMock.getAskSetup.mockResolvedValue(NO_KEY)
      deviceTranslator('unavailable')
      await openCard({ target: PASSAGE })
      await expect.element(passageCard.getByText('Translating uses your own Anthropic key.')).toBeVisible()
      await expect.element(passageCard.getByText('Or translate on this device, without a key.')).not.toBeInTheDocument()
      await expect.element(engines).not.toBeInTheDocument()
      await expect.element(passageCard.getByText(translatePrivacyText('anthropic'))).toBeVisible()
      expect(sentTo(TRANSLATE_URL)).toEqual([])
    })

    it('waits for the reader’s setup before translating, so a reader with a key isn’t translated on the device too', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      const setup = Promise.withResolvers<Setup>()
      setupMock.getAskSetup.mockReturnValue(setup.promise)
      replies.translate = () => translateJson(200, { translation: 'Es gibt einen Geist.', model: 'claude-opus-5-5' })
      const translator = deviceTranslator('available')
      await openCard({ target: PASSAGE })
      await expect.poll(() => translator.availability.mock.calls.length).toBeGreaterThan(0)
      setup.resolve(CLAUDE)
      await expect.element(passageCard.getByText('Es gibt einen Geist.')).toBeVisible()
      expect(translator.create).not.toHaveBeenCalled()
    })

    it('translates nothing on the device when the session turns out to have ended', async () => {
      localStorage.setItem(LOOKUP_PREFS_KEY, JSON.stringify({ to: 'de' }))
      setupMock.getAskSetup.mockResolvedValue({ signedIn: false })
      const translator = deviceTranslator('available')
      await openCard({ target: PASSAGE })
      await expect.element(passageCard.getByRole('link', { name: 'Sign in' })).toBeVisible()
      await expect.poll(() => translator.availability.mock.calls.length).toBeGreaterThan(0)
      expect(translator.create).not.toHaveBeenCalled()
    })

    it('still asks a signed-out reader to sign in, and asks nothing of the device', async () => {
      const translator = deviceTranslator('available')
      await openCard({ target: PASSAGE, signedIn: false })
      await expect.element(passageCard.getByText(SIGNED_OUT_TEXT)).toBeVisible()
      expect(translator.availability).not.toHaveBeenCalled()
    })
  })

  describe('keyboard', () => {
    it('moves between the tabs with the arrow keys, and Enter or Space opens one', async () => {
      await openCard()
      await expect.element(wordCard.getByRole('heading', { name: 'serendipity' })).toHaveFocus()
      await userEvent.keyboard('{Tab}')
      await expect.element(wordCard.getByRole('button', { name: 'Close' })).toHaveFocus()
      await userEvent.keyboard('{Tab}')
      await expect.element(tab('Dictionary')).toHaveFocus()

      await userEvent.keyboard('{ArrowRight}')
      await expect.element(tab('Wikipedia')).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect.element(tab('Wikipedia')).toHaveAttribute('aria-selected', 'true')
      await expect.element(panel.getByRole('heading', { name: 'Serendipity' })).toBeVisible()

      await userEvent.keyboard('{ArrowRight}')
      await expect.element(tab('Translate')).toHaveFocus()
      await userEvent.keyboard(' ')
      await expect.element(tab('Translate')).toHaveAttribute('aria-selected', 'true')
      await expect.element(panel.getByRole('combobox', { name: 'Translate to' })).toBeVisible()

      await userEvent.keyboard('{ArrowRight}')
      await expect.element(tab('Dictionary')).toHaveFocus()
      await userEvent.keyboard('{ArrowLeft}')
      await expect.element(tab('Translate')).toHaveFocus()
    })

    it('closes with Escape and puts focus back on the page', async () => {
      await openCard()
      await expect.element(wordCard.getByRole('heading', { name: 'serendipity' })).toHaveFocus()
      await userEvent.keyboard('{Escape}')
      await expect.element(wordCard).not.toBeInTheDocument()
      await expect.element(readerPage).toHaveFocus()
    })

    it('closes with Enter on its Close button', async () => {
      await openCard()
      await userEvent.keyboard('{Tab}')
      await expect.element(wordCard.getByRole('button', { name: 'Close' })).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect.element(wordCard).not.toBeInTheDocument()
      await expect.element(readerPage).toHaveFocus()
    })

    it('opens as a bottom sheet on a phone, focused on the word, and Escape closes it', async () => {
      await page.viewport(390, 844)
      await openCard({ desktop: false })
      await expect.element(wordCard).toBeVisible()
      await expect.element(wordCard.getByRole('heading', { name: 'serendipity' })).toHaveFocus()
      await expect.element(panel.getByRole('heading', { name: 'Noun' })).toBeVisible()
      await userEvent.keyboard('{Escape}')
      await expect.element(wordCard).not.toBeInTheDocument()
      await expect.element(readerPage).toHaveFocus()
    })
  })
})
