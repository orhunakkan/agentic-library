import { useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { type Locator, page, userEvent } from 'vitest/browser'
import { XrayTab } from '~/client/features/xray/XrayTab'
import { buildReaderView, positionOf } from '~/shared/content/reader-view'
import { isObject } from '~/shared/lib/json-shape'
import type { XrayEntry, XrayMentionsAnswer, XrayRefusal, XrayState } from '~/shared/xray/contract'
import { chapterFixture, metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { mountAt } from '../../../../support/client/router'

const builtView = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, chapterFixture, 'history', '2')
if (!builtView) throw new Error('The essays fixture has no page 2 of History')
const VIEW = builtView
/** History's page `n`; page 1 has no number in its address. */
const pageView = (n: number) => {
  const view = buildReaderView(
    { meta: metaFor('essays'), catalog: fixtureCatalog },
    chapterFixture,
    'history',
    n === 1 ? undefined : String(n),
  )
  if (!view) throw new Error(`The essays fixture has no page ${n} of History`)
  return view
}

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

const json = (status: number, body: XrayState | XrayMentionsAnswer | XrayRefusal) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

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
