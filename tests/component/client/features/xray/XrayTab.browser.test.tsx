import { useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { type Locator, page, userEvent } from 'vitest/browser'
import { XrayTab } from '~/client/features/xray/XrayTab'
import { positionOf } from '~/shared/content/reader-view'
import { isObject } from '~/shared/lib/json-shape'
import type { XrayEntry, XrayMentionsAnswer, XrayRefusal, XrayState } from '~/shared/xray/contract'
import { chapterFixture } from '../../../../fixtures/books'
import { reportSentBy, takingReports } from '../../../../support/client/ai-reports'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { readerViewAt } from '../../../../support/client/reader-view'
import { mountAt } from '../../../../support/client/router'

/** History's page `n`; page 1 has no number in its address. */
const pageView = (n: number) =>
  readerViewAt(chapterFixture, n === 1 ? '/read/essays/history' : `/read/essays/history/${n}`)
const VIEW = pageView(2)

/** The tab with buttons that turn the reader's page, as the docked panel stays open while they read. */
function Turning() {
  const [view, setView] = useState(VIEW)
  return (
    <>
      <button type="button" onClick={() => setView(pageView(1))}>
        Back a page
      </button>
      <button type="button" onClick={() => setView(pageView(3))}>
        On a page
      </button>
      <XrayTab view={view} signedIn />
    </>
  )
}
const PATH = `/account/xray/${VIEW.book.slug}`

const json = (status: number, body: XrayState | XrayMentionsAnswer | XrayRefusal) => Response.json(body, { status })

const DARCY: XrayEntry = {
  name: 'Mr. Darcy',
  kind: 'person',
  aliases: ['Darcy'],
  firstChapter: 0,
  notes: [
    { chapter: 0, chapterTitle: 'Arrival', note: 'Thought proud at the assembly.' },
    { chapter: 1, chapterTitle: 'Netherfield', note: 'Watches Elizabeth at Netherfield.' },
  ],
}
const PEMBERLEY: XrayEntry = {
  name: 'Pemberley',
  kind: 'place',
  aliases: [],
  firstChapter: 1,
  notes: [{ chapter: 1, chapterTitle: 'Netherfield', note: 'Darcy’s estate in Derbyshire.' }],
}
const ENTAIL: XrayEntry = {
  name: 'entail',
  kind: 'term',
  aliases: [],
  firstChapter: 0,
  notes: [{ chapter: 0, chapterTitle: 'Arrival', note: 'Why Longbourn passes to Mr. Collins.' }],
}

const state = (over: Partial<XrayState> = {}): XrayState => ({
  entries: [],
  built: [],
  missing: [0, 1, 2],
  chapter: 3,
  estimate: {
    chapters: 3,
    tokens: 42_000,
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    modelName: 'Claude Haiku 5.5',
  },
  current: { tokens: 1_800, builtTo: null, upToDate: false, builtWhole: false },
  canBuild: true,
  stopped: null,
  ...over,
})
const BUILT = state({ entries: [DARCY, PEMBERLEY, ENTAIL], built: [0, 1, 2], missing: [] })

/** An element's text, for checks on part of it: toHaveTextContent compares the whole. */
const textOf = (locator: Locator) => locator.element().textContent ?? ''

let fetchSpy: MockInstance<typeof fetch>

/** The actions posted, in order. */
const actions = () =>
  fetchSpy.mock.calls.map(([input, init]) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    return [String(input), isObject(body) ? body.action : null]
  })

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

async function mountTab({ signedIn = true, onNavigate = vi.fn() } = {}) {
  await mountAt(VIEW.canonicalPath, <XrayTab view={VIEW} signedIn={signedIn} onNavigate={onNavigate} />)
  return onNavigate
}

describe('XrayTab', () => {
  it('says what Build sends, to which model and about how many tokens, before anything is built', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, state()))
    await mountTab()
    await expect
      .element(page.getByTestId('xray-intro'))
      .toHaveTextContent(
        'X-Ray lists the people, places and terms in the chapters you’ve read. Building it sends those chapters to Claude Haiku 5.5 on your Anthropic key: about 42,000 tokens.',
      )
    await expect.element(page.getByTestId('xray-build')).toBeVisible()
    expect(actions()).toEqual([[PATH, 'view']])
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body)).position).toEqual(positionOf(VIEW))
  })

  it('builds chapter by chapter with progress, and Stop ends it keeping what was built', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, state()))
    let release: (response: Response) => void = () => {}
    fetchSpy.mockResolvedValueOnce(json(200, state({ entries: [DARCY], built: [0, 1], missing: [2] })))
    fetchSpy.mockImplementationOnce(
      (_input, init) =>
        new Promise((resolve, reject) => {
          release = resolve
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    )
    await mountTab()
    await page.getByTestId('xray-build').click()
    await expect.element(page.getByTestId('xray-progress')).toHaveTextContent('Chapter 3 of 3')
    await page.getByTestId('xray-stop').click()
    await expect.element(page.getByTestId('xray-progress')).not.toBeInTheDocument()
    await expect.poll(() => textOf(page.getByTestId('xray-entry').first())).toContain('Mr. Darcy')
    await expect.element(page.getByTestId('xray-update')).toHaveTextContent('Add chapter 3')
    release(json(200, BUILT))
    expect(actions()).toEqual([
      [PATH, 'view'],
      [PATH, 'build'],
      [PATH, 'build'],
    ])
  })

  it('lists people, places and terms with each entry’s latest note, and filters them', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, BUILT))
    await mountTab()
    await expect.element(page.getByRole('heading', { name: 'People' })).toBeVisible()
    await expect.element(page.getByRole('heading', { name: 'Places' })).toBeVisible()
    await expect.element(page.getByRole('heading', { name: 'Terms' })).toBeVisible()
    const darcy = page.getByTestId('xray-entry').first()
    await expect.poll(() => textOf(darcy)).toContain('Mr. Darcy')
    await expect.poll(() => textOf(darcy)).toContain('Darcy')
    await expect.poll(() => textOf(darcy)).toContain('Watches Elizabeth at Netherfield.')
    await expect.poll(() => textOf(darcy)).not.toContain('Thought proud')
    await userEvent.fill(page.getByTestId('xray-filter').element(), 'pemb')
    await expect.poll(() => page.getByTestId('xray-entry').elements().length).toBe(1)
    await expect.poll(() => textOf(page.getByTestId('xray-entry'))).toContain('Pemberley')
    await userEvent.fill(page.getByTestId('xray-filter').element(), 'nobody')
    await expect.element(page.getByTestId('xray-no-match')).toBeVisible()
  })

  it('has no accessibility problems with people, places and terms listed', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, BUILT))
    await mountTab()
    await expect.element(page.getByRole('heading', { name: 'Terms' })).toBeVisible()
    await expect.poll(() => page.getByTestId('xray-entry').elements().length).toBe(3)
    await expectNoAxeViolations(document.body)
  })

  it('opens an entry to every note by chapter and its mentions, each a link to its page', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, BUILT))
    fetchSpy.mockResolvedValueOnce(
      json(200, {
        mentions: [
          { href: '/read/essays/history', label: 'Ch. 1 · p. 1', snippet: [{ text: 'Mr. Darcy', hit: true }] },
          { href: '/read/essays/history/2', label: 'Ch. 1 · p. 2', snippet: [{ text: 'Darcy', hit: true }] },
        ],
      }),
    )
    const onNavigate = await mountTab()
    const toggle = page.getByTestId('xray-entry-toggle').first()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
    const notes = page.getByTestId('xray-note')
    await expect
      .poll(() => notes.elements().map((n) => n.textContent))
      .toEqual([
        'Chapter 1: ArrivalThought proud at the assembly.',
        'Chapter 2: NetherfieldWatches Elizabeth at Netherfield.',
      ])
    const links = page.getByTestId('xray-mention')
    await expect
      .poll(() => links.elements().map((l) => l.getAttribute('href')))
      .toEqual(['/read/essays/history', '/read/essays/history/2'])
    expect(fetchSpy.mock.calls[1]?.[1]?.body).toBe(
      JSON.stringify({ position: positionOf(VIEW), action: 'mentions', name: 'Mr. Darcy' }),
    )
    await links.first().click()
    expect(onNavigate).toHaveBeenCalled()
  })

  it('reports an open entry with all its notes', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, BUILT)).mockResolvedValueOnce(json(200, { mentions: [] }))
    await mountAt(VIEW.canonicalPath, takingReports(<XrayTab view={VIEW} signedIn />))
    await page.getByTestId('xray-entry-toggle').first().click()
    await expect.element(page.getByRole('button', { name: 'Report Mr. Darcy' })).toBeVisible()
    expect(await reportSentBy(page.getByTestId('ai-report'))).toEqual({
      surface: 'xray',
      reason: 'other',
      answer: 'Mr. Darcy (Darcy)\n\nThought proud at the assembly.\n\nWatches Elizabeth at Netherfield.',
    })
  })

  it('offers to add the chapters finished since the last build', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, state({ entries: [DARCY], built: [0], missing: [1, 2] })))
    fetchSpy.mockResolvedValueOnce(json(200, BUILT))
    await mountTab()
    const update = page.getByTestId('xray-update')
    await expect.element(update).toHaveTextContent('Add chapters 2–3')
    await expect.poll(() => textOf(page.getByTestId('xray-update-estimate'))).toContain('about 42,000 tokens')
    await update.click()
    await expect.element(update).not.toBeInTheDocument()
    expect(actions().at(-1)).toEqual([PATH, 'build'])
  })

  it('offers to add the chapter the reader is in, up to their page, with its estimate', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, BUILT))
    fetchSpy.mockResolvedValueOnce(
      json(
        200,
        state({
          ...BUILT,
          entries: [...BUILT.entries],
          current: { tokens: 1_800, builtTo: 'Ch. 1 · p. 2', upToDate: true, builtWhole: false },
        }),
      ),
    )
    await mountTab()
    const add = page.getByTestId('xray-build-current')
    await expect.element(add).toHaveTextContent('Add this chapter up to your page')
    await expect.poll(() => textOf(page.getByTestId('xray-current'))).toContain('about 1,800 tokens')
    await add.click()
    await expect.element(add).not.toBeInTheDocument()
    await expect
      .element(page.getByTestId('xray-current'))
      .toHaveTextContent('This chapter is in X-Ray up to Ch. 1 · p. 2, the page you’re on.')
    expect(fetchSpy.mock.calls.at(-1)?.[1]?.body).toBe(
      JSON.stringify({ position: positionOf(VIEW), action: 'build', scope: 'current' }),
    )
  })

  it('says how far the chapter is added when the reader has read on, and offers to add the rest', async () => {
    fetchSpy.mockResolvedValueOnce(
      json(
        200,
        state({ ...BUILT, current: { tokens: 900, builtTo: 'Ch. 1 · p. 1', upToDate: false, builtWhole: false } }),
      ),
    )
    await mountTab()
    await expect
      .poll(() => textOf(page.getByTestId('xray-current')))
      .toContain('This chapter is in X-Ray up to Ch. 1 · p. 1.')
    await expect.element(page.getByTestId('xray-build-current')).toBeVisible()
  })

  it('offers nothing to add in a chapter already built whole, before the reader went back into it', async () => {
    fetchSpy.mockResolvedValueOnce(
      json(200, state({ ...BUILT, current: { tokens: 900, builtTo: null, upToDate: false, builtWhole: true } })),
    )
    await mountTab()
    await expect
      .element(page.getByTestId('xray-current'))
      .toHaveTextContent('This chapter is built. Its entries appear when you finish it again.')
    await expect.element(page.getByTestId('xray-build-current')).not.toBeInTheDocument()
  })

  it('follows the reader’s page with the tab open, without reloading the list', async () => {
    const addedHere = { tokens: 1_800, builtTo: 'Ch. 1 · p. 2', upToDate: true, builtWhole: false }
    fetchSpy.mockResolvedValueOnce(json(200, state({ ...BUILT, current: addedHere })))
    fetchSpy.mockResolvedValueOnce(json(200, state({ ...BUILT, current: { ...addedHere, upToDate: false } })))
    await mountAt(VIEW.canonicalPath, <Turning />)
    await expect.element(page.getByTestId('xray-build-current')).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'On a page' }).click()
    await expect.element(page.getByTestId('xray-build-current')).toBeVisible()
    await expect.element(page.getByTestId('xray-loading')).not.toBeInTheDocument()
    expect(actions()).toEqual([
      [PATH, 'view'],
      [PATH, 'view'],
    ])
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body)).position).toEqual(positionOf(pageView(3)))
  })

  it('finds an open entry’s mentions again when the reader turns back a page', async () => {
    const onPage2 = { href: '/read/essays/history/2', label: 'Ch. 1 · p. 2', snippet: [{ text: 'Darcy', hit: true }] }
    /** Answers by what is asked: the state, or mentions up to the page asked about, page 2 naming Darcy. */
    fetchSpy.mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body))
      if (body.action !== 'mentions') return json(200, BUILT)
      return json(200, { mentions: body.position.page >= 2 ? [onPage2] : [] })
    })
    await mountAt(VIEW.canonicalPath, <Turning />)
    await page.getByTestId('xray-entry-toggle').first().click()
    await expect.poll(() => page.getByTestId('xray-mention').elements().length).toBe(1)
    await page.getByRole('button', { name: 'Back a page' }).click()
    await expect.poll(() => page.getByTestId('xray-mention').elements().length).toBe(0)
    const mentionsAsked = fetchSpy.mock.calls
      .map(([, init]) => JSON.parse(String(init?.body)))
      .filter((body) => body.action === 'mentions')
      .map((body) => body.position)
    expect(mentionsAsked).toEqual([positionOf(VIEW), positionOf(pageView(1))])
  })

  it('deletes the book’s X-Ray only after a confirm step', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, BUILT))
    fetchSpy.mockResolvedValueOnce(json(200, state()))
    await mountTab()
    await page.getByTestId('xray-delete').click()
    expect(actions()).toEqual([[PATH, 'view']])
    await page.getByTestId('xray-delete-cancel').click()
    await expect.element(page.getByTestId('xray-delete')).toBeVisible()
    await page.getByTestId('xray-delete').click()
    await page.getByTestId('xray-delete-confirm').click()
    await expect.element(page.getByTestId('xray-build')).toBeVisible()
    expect(actions().at(-1)).toEqual([PATH, 'delete'])
  })

  it('asks a signed-out reader to sign in, and sends nothing', async () => {
    await mountTab({ signedIn: false })
    await expect.element(page.getByTestId('xray-sign-in')).toBeVisible()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('links a reader with no key to the API keys page', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, state({ canBuild: false })))
    await mountTab()
    await expect.element(page.getByTestId('xray-problem')).toHaveTextContent('Add an Anthropic API key to build X-Ray.')
    await expect.element(page.getByTestId('xray-api-keys')).toHaveAttribute('href', '/account/api-keys')
    await expect.element(page.getByTestId('xray-build')).not.toBeInTheDocument()
  })

  it('says when to try again after the hourly limit, keeping the chapters built', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, state()))
    fetchSpy.mockResolvedValueOnce(
      json(
        200,
        state({
          entries: [DARCY],
          built: [0],
          missing: [1, 2],
          stopped: { error: 'rate', retryAt: '2026-12-03T16:05:00Z' },
        }),
      ),
    )
    await mountTab()
    await page.getByTestId('xray-build').click()
    await expect.poll(() => textOf(page.getByTestId('xray-problem'))).toContain('this hour. Try again at ')
    await expect.poll(() => textOf(page.getByTestId('xray-entry'))).toContain('Mr. Darcy')
    await expect.element(page.getByTestId('xray-update')).toHaveTextContent('Add chapters 2–3')
  })

  it.each([
    ['key_rejected', 'Anthropic rejected your API key. Update it on the API keys page.'],
    ['billing', 'Anthropic couldn’t bill your account. Check your plan or credits in the Claude Console.'],
    ['busy', 'Anthropic is busy. Try again in a moment.'],
    ['failed', 'Couldn’t build X-Ray. Try again.'],
  ] as const)('shows %s from a build, with nothing shown as built', async (error, text) => {
    fetchSpy.mockResolvedValueOnce(json(200, state()))
    fetchSpy.mockResolvedValueOnce(json(200, state({ stopped: { error, retryAt: null } })))
    await mountTab()
    await page.getByTestId('xray-build').click()
    await expect.element(page.getByTestId('xray-problem')).toHaveTextContent(text)
    await expect.element(page.getByTestId('xray-entry')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('xray-build')).toBeVisible()
  })

  it('shows a refused load, and tries again', async () => {
    fetchSpy.mockResolvedValueOnce(json(404, { error: 'not_found' }))
    fetchSpy.mockResolvedValueOnce(json(200, BUILT))
    await mountTab()
    await expect.element(page.getByTestId('xray-problem')).toHaveTextContent('X-Ray isn’t available for this book.')
    await page.getByTestId('xray-retry').click()
    await expect.element(page.getByTestId('xray-entry').first()).toBeVisible()
  })
})

/**
 * The entries the text tests show. Their names, notes and chapter titles come from the book and the model, so they're
 * accented, and so are the page labels and the model's name, which the server sends: data never reads as English left
 * untranslated in the pseudo-locale.
 */
const TEXT_DARCY: XrayEntry = {
  name: 'Mŕ. Đāŕçŷ',
  kind: 'person',
  aliases: ['Đāŕçŷ'],
  firstChapter: 0,
  notes: [
    { chapter: 0, chapterTitle: 'Āŕŕĩṽāļ', note: 'Ţĥōūĝĥţ ƥŕōūđ āţ ţĥē āśśēmƀļŷ.' },
    { chapter: 1, chapterTitle: '', note: 'Ŵāţçĥēś Ēļĩźāƀēţĥ.' },
  ],
}
const TEXT_PLACE: XrayEntry = {
  ...PEMBERLEY,
  name: 'Ƥēmƀēŕļēŷ',
  notes: [{ chapter: 1, chapterTitle: 'Ñēţĥēŕƒĩēļđ', note: 'Đāŕçŷ’ś ēśţāţē.' }],
}
const TEXT_TERM: XrayEntry = {
  ...ENTAIL,
  name: 'ēñţāĩļ',
  notes: [{ chapter: 0, chapterTitle: 'Āŕŕĩṽāļ', note: 'Ŵĥŷ ĩţ ƥāśśēś ōñ.' }],
}
const TEXT_ESTIMATE = { ...state().estimate, modelName: 'Çļāūđē Ĥāĩķū 5.5' }
const textState = (over: Partial<XrayState> = {}) => state({ estimate: TEXT_ESTIMATE, ...over })
const TEXT_BUILT = textState({ entries: [TEXT_DARCY, TEXT_PLACE, TEXT_TERM], built: [0, 1, 2], missing: [] })
/** A retry time at 16:05 on the renderer's own clock, so the line reads the same on every machine. */
const RETRY_AT = new Date(2026, 11, 3, 16, 5).toISOString()

/** Mounts the tab in `locale` after its first load answers `first`, then takes `steps`. */
async function showTab(
  locale: 'en' | 'en-XA',
  first: XrayState | null,
  steps: () => Promise<void> = async () => {},
  { signedIn = true } = {},
) {
  if (first) fetchSpy.mockResolvedValueOnce(json(200, first))
  else fetchSpy.mockImplementationOnce(() => new Promise(() => {}))
  await mountAt(VIEW.canonicalPath, <XrayTab view={VIEW} signedIn={signedIn} />, { locale })
  await steps()
}

const openFirstEntry = () => page.getByTestId('xray-entry-toggle').first().click()

/**
 * Every state of the X-Ray tab: signed out, loading, a refused load, before anything is built on each provider, with
 * no key, building, stopped, the hourly limit, the index with its entries open, filtered and with mentions, the
 * reader's chapter at each stage, and the delete step.
 */
const XRAY_STATES: [string, (locale: 'en' | 'en-XA') => Promise<void>][] = [
  ['signed out', (locale) => showTab(locale, null, async () => {}, { signedIn: false })],
  ['loading', (locale) => showTab(locale, null, () => expect.element(page.getByTestId('xray-loading')).toBeVisible())],
  [
    'a refused load',
    async (locale) => {
      fetchSpy.mockResolvedValueOnce(json(404, { error: 'not_found' }))
      await mountAt(VIEW.canonicalPath, <XrayTab view={VIEW} signedIn />, { locale })
      await expect.element(page.getByTestId('xray-retry')).toBeVisible()
    },
  ],
  [
    'nothing built, on Anthropic',
    (locale) => showTab(locale, textState(), () => expect.element(page.getByTestId('xray-build')).toBeVisible()),
  ],
  [
    'nothing built, on the reader’s endpoint',
    (locale) =>
      showTab(locale, textState({ estimate: { ...TEXT_ESTIMATE, provider: 'compatible' } }), () =>
        expect.element(page.getByTestId('xray-build')).toBeVisible(),
      ),
  ],
  [
    'nothing built and no chapter finished',
    (locale) =>
      showTab(locale, textState({ missing: [] }), () => expect.element(page.getByTestId('xray-intro')).toBeVisible()),
  ],
  [
    'no OpenAI key',
    (locale) =>
      showTab(locale, textState({ canBuild: false, estimate: { ...TEXT_ESTIMATE, provider: 'openai' } }), () =>
        expect.element(page.getByTestId('xray-api-keys')).toBeVisible(),
      ),
  ],
  [
    'no endpoint',
    (locale) =>
      showTab(locale, textState({ canBuild: false, estimate: { ...TEXT_ESTIMATE, provider: 'compatible' } }), () =>
        expect.element(page.getByTestId('xray-api-keys')).toBeVisible(),
      ),
  ],
  [
    'building',
    (locale) =>
      showTab(locale, textState(), async () => {
        fetchSpy.mockImplementationOnce(() => new Promise(() => {}))
        await page.getByTestId('xray-build').click()
        await expect.element(page.getByTestId('xray-progress')).toBeVisible()
      }),
  ],
  [
    'stopped',
    (locale) =>
      showTab(locale, textState(), async () => {
        fetchSpy.mockResolvedValueOnce(json(200, textState({ entries: [TEXT_DARCY], built: [0], missing: [1, 2] })))
        fetchSpy.mockImplementationOnce(
          (_input, init) =>
            new Promise((_resolve, reject) =>
              init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
            ),
        )
        await page.getByTestId('xray-build').click()
        await expect.poll(() => fetchSpy.mock.calls.length).toBe(3)
        await page.getByTestId('xray-stop').click()
        await expect.element(page.getByTestId('xray-update')).toBeVisible()
      }),
  ],
  [
    'the hourly limit',
    (locale) =>
      showTab(locale, textState(), async () => {
        fetchSpy.mockResolvedValueOnce(
          json(
            200,
            textState({
              entries: [TEXT_DARCY],
              built: [0],
              missing: [1],
              stopped: { error: 'rate', retryAt: RETRY_AT },
            }),
          ),
        )
        await page.getByTestId('xray-build').click()
        await expect.element(page.getByTestId('xray-problem')).toBeVisible()
      }),
  ],
  [
    'the provider busy',
    (locale) =>
      showTab(locale, textState(), async () => {
        fetchSpy.mockResolvedValueOnce(json(200, textState({ stopped: { error: 'busy', retryAt: null } })))
        await page.getByTestId('xray-build').click()
        await expect.element(page.getByTestId('xray-problem')).toBeVisible()
      }),
  ],
  [
    'the index',
    (locale) => showTab(locale, TEXT_BUILT, () => expect.element(page.getByTestId('xray-entry').first()).toBeVisible()),
  ],
  [
    'chapters to add',
    (locale) =>
      showTab(locale, textState({ ...TEXT_BUILT, built: [0], missing: [1, 2] }), () =>
        expect.element(page.getByTestId('xray-update')).toBeVisible(),
      ),
  ],
  [
    'one chapter to add',
    (locale) =>
      showTab(locale, textState({ ...TEXT_BUILT, built: [0, 1], missing: [2] }), () =>
        expect.element(page.getByTestId('xray-update')).toBeVisible(),
      ),
  ],
  [
    'an entry open with its mentions',
    (locale) =>
      showTab(locale, TEXT_BUILT, async () => {
        fetchSpy.mockResolvedValueOnce(
          json(200, {
            mentions: [
              {
                href: '/read/essays/history',
                label: 'Çĥ. 1 · ƥ. 1',
                snippet: [
                  { text: 'Mŕ. Đāŕçŷ', hit: true },
                  { text: ' śāĩđ', hit: false },
                ],
              },
            ],
          }),
        )
        await openFirstEntry()
        await expect.element(page.getByTestId('xray-mention')).toBeVisible()
      }),
  ],
  [
    'an entry open, finding its mentions',
    (locale) =>
      showTab(locale, TEXT_BUILT, async () => {
        fetchSpy.mockImplementationOnce(() => new Promise(() => {}))
        await openFirstEntry()
        await expect.element(page.getByTestId('xray-note').first()).toBeVisible()
      }),
  ],
  [
    'an entry open, named nowhere yet',
    (locale) =>
      showTab(locale, TEXT_BUILT, async () => {
        fetchSpy.mockResolvedValueOnce(json(200, { mentions: [] }))
        await openFirstEntry()
        await expect.poll(() => fetchSpy.mock.calls.length).toBe(2)
        await expect.element(page.getByTestId('xray-note').first()).toBeVisible()
      }),
  ],
  [
    'an entry open, its mentions not found',
    (locale) =>
      showTab(locale, TEXT_BUILT, async () => {
        fetchSpy.mockResolvedValueOnce(json(500, { error: 'failed' }))
        await openFirstEntry()
        await expect.element(page.getByTestId('xray-mentions-failed')).toBeVisible()
      }),
  ],
  [
    'a filter that matches nothing',
    (locale) =>
      showTab(locale, TEXT_BUILT, async () => {
        await expect.element(page.getByTestId('xray-filter')).toBeVisible()
        await userEvent.fill(page.getByTestId('xray-filter').element(), 'ńōƀōđŷ')
        await expect.element(page.getByTestId('xray-no-match')).toBeVisible()
      }),
  ],
  [
    'the reader’s chapter not added',
    (locale) => showTab(locale, TEXT_BUILT, () => expect.element(page.getByTestId('xray-build-current')).toBeVisible()),
  ],
  [
    'the reader’s chapter added up to their page',
    (locale) =>
      showTab(
        locale,
        textState({
          ...TEXT_BUILT,
          current: { tokens: 900, builtTo: 'Çĥ. 1 · ƥ. 2', upToDate: true, builtWhole: false },
        }),
        () => expect.element(page.getByTestId('xray-current')).toBeVisible(),
      ),
  ],
  [
    'the reader’s chapter added up to an earlier page',
    (locale) =>
      showTab(
        locale,
        textState({
          ...TEXT_BUILT,
          current: { tokens: 900, builtTo: 'Çĥ. 1 · ƥ. 1', upToDate: false, builtWhole: false },
        }),
        () => expect.element(page.getByTestId('xray-build-current')).toBeVisible(),
      ),
  ],
  [
    'the reader’s chapter built whole',
    (locale) =>
      showTab(
        locale,
        textState({ ...TEXT_BUILT, current: { tokens: 900, builtTo: null, upToDate: false, builtWhole: true } }),
        () => expect.element(page.getByTestId('xray-current')).toBeVisible(),
      ),
  ],
  [
    'adding the reader’s chapter',
    (locale) =>
      showTab(locale, TEXT_BUILT, async () => {
        fetchSpy.mockImplementationOnce(() => new Promise(() => {}))
        await page.getByTestId('xray-build-current').click()
        await expect.element(page.getByTestId('xray-adding')).toBeVisible()
      }),
  ],
  [
    'deleting',
    (locale) =>
      showTab(locale, TEXT_BUILT, async () => {
        await page.getByTestId('xray-delete').click()
        await expect.element(page.getByTestId('xray-delete-confirm')).toBeVisible()
      }),
  ],
]

describe('the X-Ray tab’s text', () => {
  it.each(XRAY_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    await show('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(XRAY_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    /** The time to try again is Intl's, on the locale's own clock, which in en-XA is English's 12-hour one. */
    expect(untranslatedWords(visibleText(document.body), ['Anthropic', 'OpenAI', 'AM', 'PM'])).toEqual([])
  })
})
