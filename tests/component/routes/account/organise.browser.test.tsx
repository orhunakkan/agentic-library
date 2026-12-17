import '~/client/styles/app.css'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ASK_EVERY_MS } from '~/client/features/organise/OrganisePage'
import { Route } from '~/routes/account/organise'
import {
  ORGANISE_DONE,
  ORGANISE_ERRORS,
  type OrganisePageView,
  type OrganiseProblem,
  type OrganiseProgress,
  type OrganiseRunView,
  type SuggestionGroup,
} from '~/shared/organise/contract'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

const server = vi.hoisted(() => ({
  getOrganisePage: vi.fn<(input: { data: { book?: string } }) => Promise<OrganisePageView>>(),
  getOrganiseProgress: vi.fn<() => Promise<OrganiseProgress>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/organise/actions', () => ({ handleOrganise: vi.fn() }))

const BOOK = '6f1c0000-0000-4000-8000-000000000001'
const KEY = 'a-key-for-claude'
const CLAUDE = { provider: 'anthropic', model: 'claude-haiku-5-5', key: KEY } as const
const PLAN = { items: 100, requests: 10, tokens: 120_000 }
const NOTHING = { items: 0, requests: 0, tokens: 0 }

const data = (over: Partial<OrganisePageView> = {}): OrganisePageView => ({
  answers: CLAUDE,
  run: { state: 'idle' },
  proposed: 0,
  scopes: [
    { scope: 'books', count: 120, plan: PLAN },
    { scope: 'articles', count: 0, plan: NOTHING },
    { scope: 'highlights', count: 1, plan: { items: 1, requests: 1, tokens: 400 } },
  ],
  settled: 0,
  full: false,
  clearable: false,
  book: null,
  groups: [],
  ...over,
})

type Going = Exclude<OrganiseRunView, { state: 'idle' }>
const run = (over: Partial<Going> = {}): Going => ({
  state: 'running',
  done: 40,
  total: 100,
  failed: 0,
  problem: null,
  retryAt: null,
  ...over,
})

const item = (id: string, text: string, by: string | null = 'ádá') => ({ id, text, by })
const HISTORY: SuggestionGroup = {
  kind: 'book',
  name: 'History',
  isNew: false,
  items: [item('a', 'Tea'), item('b', 'Ships')],
}
const TRADE: SuggestionGroup = { kind: 'book', name: 'Trade', isNew: true, items: [item('a', 'Tea')] }
const WIT: SuggestionGroup = {
  kind: 'highlight',
  name: 'wit',
  isNew: true,
  items: [item('c', 'It is a truth', 'Pride and Prejudice'), item('d', 'However little known', null)],
}

const open = (
  over: Partial<OrganisePageView> = {},
  { query = '', ...context }: TestRouteContext & { query?: string } = {},
) => {
  server.getOrganisePage.mockResolvedValue(data(over))
  return mountRoute(
    Route,
    '/account/organise',
    { sourceUrl: null },
    { url: `/account/organise${query}`, context: { viewer: { username: 'ádá' }, ...context } },
  )
}

const formOf = (element: Element) => {
  const form = element.closest('form')
  if (!form) throw new Error('not in a form')
  return form
}
/** What pressing a button posts, with the button's own value. */
const posted = (button: HTMLElement | SVGElement) => {
  const form = formOf(button)
  return {
    post: [form.getAttribute('method'), form.getAttribute('action')],
    fields: [...new FormData(form, button as HTMLButtonElement)],
  }
}
const POST = ['post', '/account/organise']
const keyed = (testId: string, key: string) => {
  const found = page
    .getByTestId(testId)
    .elements()
    .find((element) => element.getAttribute('data-key') === key)
  if (!found) throw new Error(`no ${testId} for ${key}`)
  return page.elementLocator(found)
}
const scope = (name: string) => keyed('organise-scope', name)
const group = (key: string) => keyed('organise-group', key)

beforeEach(() => {
  server.getOrganisePage.mockReset()
  server.getOrganiseProgress.mockReset()
})

describe('/account/organise', () => {
  it('sends a signed-out visitor to sign in, and back to the book they came for', async () => {
    const router = await open({}, { viewer: null, query: `?book=${BOOK}` })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: `/account/organise?book=${BOOK}` })
  })

  it('counts what isn’t sorted, and says what a press sends, where, and in how many requests at most', async () => {
    const router = await open()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Organise' })).toBeVisible()
    expect(pageTitle(router)).toBe('Organise | Folio')
    await expect
      .element(page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Organise' }))
      .toHaveAttribute('aria-current', 'page')
    const books = scope('books')
    await expect
      .element(books.getByTestId('organise-count'))
      .toHaveTextContent('120 books and audiobooks on no shelf that your model hasn’t looked at.')
    await expect
      .element(books.getByTestId('organise-estimate'))
      .toHaveTextContent('At most about 10 requests and 120,000 tokens sent, with the answers on top.')
    await expect
      .element(books.getByTestId('organise-newest'))
      .toHaveTextContent('Start takes the newest 100. Press it again later for more.')
    await expect.element(books).toMatchTextContent(/Sent for each: its title, author, language, description/)
    await expect
      .element(books.getByTestId('organise-answers'))
      .toHaveTextContent(
        'It goes to Anthropic, for your Ask model, Claude Haiku 5.5, on your own API key, and they bill you for it.',
      )
    expect(posted(books.getByTestId('organise-start').element())).toEqual({
      post: POST,
      fields: [
        ['intent', 'start'],
        ['answers', KEY],
        ['scope', 'books'],
      ],
    })
    await expect.element(scope('articles').getByTestId('organise-start')).toBeDisabled()
    expect(scope('articles').getByTestId('organise-estimate').elements()).toEqual([])
    await expect
      .element(scope('highlights').getByTestId('organise-estimate'))
      .toHaveTextContent('At most about 1 request and 400 tokens sent, with the answers on top.')
    expect(page.getByTestId('organise-run').elements()).toEqual([])
    expect(page.getByTestId('organise-clear').elements()).toEqual([])
    await expectNoAxeViolations()
  })

  it('names the reader’s own endpoint', async () => {
    await open({ answers: { provider: 'compatible', model: 'llama-4', key: KEY } })
    await expect
      .element(scope('books').getByTestId('organise-answers'))
      .toHaveTextContent('It goes to your own endpoint, for your Ask model, llama-4.')
  })

  it('leads to API keys when no model can answer, and starts nothing', async () => {
    await open({ answers: null, scopes: data().scopes.map((view) => ({ ...view, plan: null })) })
    await expect.element(scope('books').getByTestId('organise-keys')).toHaveAttribute('href', '/account/api-keys')
    for (const button of page.getByTestId('organise-start').elements()) expect(button).toBeDisabled()
    await expectNoAxeViolations()
  })

  it('offers one book by itself when it is opened for it, and every form lands back on it', async () => {
    await open(
      {
        book: { id: BOOK, title: 'Tea', href: `/account/books/${BOOK}`, plan: PLAN, settled: true },
        groups: [TRADE],
      },
      { query: `?book=${BOOK}` },
    )
    expect(server.getOrganisePage).toHaveBeenCalledWith({ data: { book: BOOK } })
    await expect.element(page.getByTestId('organise-book-link')).toHaveAttribute('href', `/account/books/${BOOK}`)
    await expect
      .element(page.getByTestId('organise-book-settled'))
      .toHaveTextContent('No shelf to suggest for this book.')
    expect(posted(page.getByTestId('organise-start-book').element()).fields).toEqual([
      ['intent', 'start'],
      ['answers', KEY],
      ['book', BOOK],
    ])
    expect(posted(scope('books').getByTestId('organise-start').element()).fields).toEqual([
      ['intent', 'start'],
      ['answers', KEY],
      ['book', BOOK],
      ['scope', 'books'],
    ])
    expect(posted(page.getByTestId('organise-apply').element()).fields).toContainEqual(['book', BOOK])
    await expectNoAxeViolations()
  })

  it('lists the suggestions by shelf and by tag, all ticked, and posts those left ticked', async () => {
    await open({ groups: [HISTORY, TRADE, WIT], clearable: true, settled: 3 })
    const history = group('book History')
    expect(history.getByTestId('organise-new').elements()).toEqual([])
    await expect.element(group('book Trade').getByTestId('organise-new')).toHaveTextContent('New')
    for (const box of page.getByTestId('organise-item').elements()) expect(box).toBeChecked()
    await userEvent.click(history.getByRole('checkbox', { name: /Ships/ }))
    expect(posted(history.getByRole('button', { name: 'Add to History' }).element())).toEqual({
      post: POST,
      fields: [
        ['kind', 'book'],
        ['name', 'History'],
        ['item', 'a'],
        ['intent', 'apply'],
      ],
    })
    expect(posted(history.getByRole('button', { name: 'Dismiss for History' }).element()).fields.at(-1)).toEqual([
      'intent',
      'dismiss',
    ])
    const wit = group('highlight wit')
    await expect.element(wit).toMatchTextContent(/It is a truth.*Pride and Prejudice.*However little known/)
    await expect.element(wit.getByRole('button', { name: 'Add the tag wit' })).toBeVisible()
    await expect
      .element(page.getByTestId('organise-settled'))
      .toHaveTextContent(
        '3 looked at, with nothing left to suggest. They aren’t sent again for 30 days, unless you press Clear.',
      )
    expect(posted(page.getByTestId('organise-clear').element()).fields).toEqual([['intent', 'clear']])
    await expectNoAxeViolations()
  })

  it('offers Clear for suggestions with nothing settled', async () => {
    await open({ groups: [TRADE], clearable: true })
    await expect.element(page.getByTestId('organise-clear')).toBeVisible()
    expect(page.getByTestId('organise-settled').elements()).toEqual([])
  })

  it('says how far a run got, offers Stop, and starts no other', async () => {
    await open({ run: run() })
    await expect.element(page.getByTestId('organise-progress')).toHaveTextContent('Looked at 40 of 100')
    expect(posted(page.getByTestId('organise-stop').element()).fields).toEqual([['intent', 'stop']])
    expect(page.getByTestId('organise-continue').elements()).toEqual([])
    /** The link is for a reader with no JavaScript, who has nothing to refresh the page for them. */
    expect(page.getByTestId('organise-reload').elements()).toEqual([])
    await expect.element(scope('books').getByTestId('organise-start')).toBeDisabled()
    await expectNoAxeViolations()
  })

  it.each<[string, Partial<Going>, RegExp]>([
    ['interrupted', { state: 'interrupted' }, /^Folio restarted while your model was answering/],
    ['at the limit', { problem: 'limited', retryAt: '2026-12-17T10:30:00.000Z' }, /Continue after \d\d:\d\d\.$/],
    ['at the limit with no time', { problem: 'limited' }, /Continue later\.$/],
    ['after a rejected key', { problem: 'key_rejected' }, /^Your API key was refused/],
    ['after a changed model', { problem: 'model_changed' }, /^Your Ask model or endpoint changed/],
  ])('says why a run waits, with Continue and Stop: %s', async (_name, over, why) => {
    await open({ run: run({ state: 'paused', ...over }) })
    await expect.element(page.getByTestId('organise-why')).toMatchTextContent(why)
    expect(posted(page.getByTestId('organise-continue').element()).fields).toEqual([
      ['intent', 'continue'],
      ['answers', KEY],
    ])
    await expect.element(page.getByTestId('organise-stop')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('says how many the model couldn’t sort, where that is the only reason to wait', async () => {
    await open({ run: run({ state: 'paused', done: 90, failed: 10 }) })
    await expect
      .element(page.getByTestId('organise-failed'))
      .toHaveTextContent('Your model’s answers about 10 of them couldn’t be read. Continue tries them again.')
    expect(page.getByTestId('organise-why').elements()).toEqual([])
  })

  it('says what a form came to', async () => {
    await open({}, { query: '?status=shelved&count=2' })
    await expect.element(page.getByTestId('organise-notice')).toHaveTextContent('2 added to the shelf.')
  })

  it('says that a run began while it goes on', async () => {
    await open({ run: run() }, { query: '?status=started' })
    await expect
      .element(page.getByTestId('organise-notice'))
      .toHaveTextContent('Started. What your model suggests shows here as it comes. You can leave this page meanwhile.')
  })

  it('says nothing of a start whose run is over', async () => {
    await open({}, { query: '?status=started' })
    await expect.element(page.getByTestId('organise-title')).toBeVisible()
    expect(page.getByTestId('organise-notice').elements()).toEqual([])
  })

  it('says a refused form as an alert, and ignores what isn’t in its address’s words', async () => {
    await open({}, { query: '?error=none&count=-1&book=x' })
    await expect.element(page.getByRole('alert')).toHaveTextContent('Nothing was ticked, so nothing changed.')
    expect(server.getOrganisePage).toHaveBeenCalledWith({ data: { book: undefined } })
  })

  it('says when as many suggestions wait as may', async () => {
    await open({ full: true, groups: [TRADE] })
    await expect.element(page.getByTestId('organise-full')).toMatchTextContent(/^500 suggestions are waiting/)
  })
})

describe('while a run goes on', () => {
  /** Lets one round of asking go by, its timer faked and its answers real. */
  const tick = () => vi.advanceTimersByTimeAsync(ASK_EVERY_MS)
  const progress = (over: Partial<Going>, proposed: number) => ({ run: run(over), proposed })
  const keys = () =>
    page
      .getByTestId('organise-group')
      .elements()
      .map((element) => element.getAttribute('data-key'))

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('asks only how far it got, and holds new suggestions until the reader asks for them, keeping the ticks', async () => {
    await open({ run: run(), proposed: 2, groups: [HISTORY] })
    const ships = group('book History').getByRole('checkbox', { name: /Ships/ })
    await userEvent.click(ships)
    ships.element().focus()

    const more: SuggestionGroup = { ...TRADE, items: [item('x', 'Sails'), item('y', 'Ropes'), item('z', 'Masts')] }
    const grown = { ...HISTORY, items: [...HISTORY.items, item('e', 'Silk')] }
    const later = data({ run: run({ done: 50 }), proposed: 6, groups: [more, grown] })
    server.getOrganisePage.mockResolvedValue(later)
    server.getOrganiseProgress.mockResolvedValue(progress({ done: 50 }, 6))
    const pages = server.getOrganisePage.mock.calls.length
    await tick()
    await expect.element(page.getByTestId('organise-progress')).toHaveTextContent('Looked at 50 of 100')
    await expect.element(page.getByTestId('organise-more')).toHaveTextContent('New suggestions have come in.')
    expect(keys()).toEqual(['book History'])
    expect(page.getByRole('checkbox', { name: /Silk/ }).elements()).toEqual([])
    expect(server.getOrganisePage.mock.calls).toHaveLength(pages)
    await expect.element(ships).not.toBeChecked()
    await expect.element(ships).toHaveFocus()
    await expectNoAxeViolations()

    await userEvent.click(page.getByRole('button', { name: 'Show them' }))
    await expect.element(page.getByRole('checkbox', { name: /Silk/ })).toBeChecked()
    expect(keys()).toEqual(['book Trade', 'book History'])
    await expect.element(ships).not.toBeChecked()
    await expect.element(page.getByTestId('organise-more')).toHaveTextContent('')
    await expect.element(page.getByTestId('organise-suggestions')).toHaveFocus()
  })

  it('shows the first suggestions by itself, as there is nothing to disturb yet', async () => {
    await open({ run: run({ done: 0 }) })
    server.getOrganisePage.mockResolvedValue(data({ run: run(), proposed: 2, groups: [HISTORY] }))
    server.getOrganiseProgress.mockResolvedValue(progress({}, 2))
    await tick()
    await expect.element(group('book History')).toBeVisible()
    await expect.element(page.getByTestId('organise-more')).toHaveTextContent('')
  })

  it('says when it is over, lets another start, and asks no more', async () => {
    await open({ run: run(), proposed: 2, groups: [HISTORY] })
    server.getOrganisePage.mockResolvedValue(data({ proposed: 2, groups: [HISTORY] }))
    server.getOrganiseProgress.mockResolvedValue({ run: { state: 'idle' }, proposed: 2 })
    await tick()
    await expect.element(page.getByTestId('organise-progress')).toHaveTextContent('Finished. Nothing more is sent.')
    await expect.element(scope('books').getByTestId('organise-start')).toBeEnabled()
    const asked = server.getOrganiseProgress.mock.calls.length
    await tick()
    await tick()
    expect(server.getOrganiseProgress.mock.calls).toHaveLength(asked)
  })

  it('leaves the page as it was when an answer doesn’t come, and asks again', async () => {
    await open({ run: run(), proposed: 2, groups: [HISTORY] })
    server.getOrganiseProgress.mockRejectedValueOnce(new Error('offline'))
    await tick()
    await expect.element(page.getByTestId('organise-progress')).toHaveTextContent('Looked at 40 of 100')
    server.getOrganiseProgress.mockResolvedValue(progress({ done: 60 }, 2))
    await tick()
    await expect.element(page.getByTestId('organise-progress')).toHaveTextContent('Looked at 60 of 100')
  })

  it('asks nothing while an answer is on its way, so a slow one never comes after a newer', async () => {
    await open({ run: run() })
    let answer = (_progress: OrganiseProgress) => {}
    server.getOrganiseProgress.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    await tick()
    await tick()
    expect(server.getOrganiseProgress).toHaveBeenCalledOnce()
    answer(progress({ done: 70 }, 0))
    await expect.element(page.getByTestId('organise-progress')).toHaveTextContent('Looked at 70 of 100')
    server.getOrganiseProgress.mockResolvedValue(progress({ done: 80 }, 0))
    await tick()
    await expect.element(page.getByTestId('organise-progress')).toHaveTextContent('Looked at 80 of 100')
  })

  it('asks nothing while the page is out of view', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    try {
      await open({ run: run() })
      await tick()
      expect(server.getOrganiseProgress).not.toHaveBeenCalled()
    } finally {
      visibility.mockRestore()
    }
  })
})

describe('in the pseudo-locale', () => {
  const PROBLEMS: OrganiseProblem[] = [
    'no_key',
    'model_changed',
    'key_rejected',
    'billing',
    'busy',
    'unreachable',
    'bad_format',
    'too_long',
    'failed',
    'limited',
  ]
  /** The names of models, makers, shelves and books, which stay as they are. */
  const NAMES = ['Anthropic', 'Claude', 'Haiku', 'Folio', 'llama']
  const words = async (over: Partial<OrganisePageView>, query = '') => {
    await open({ groups: [], ...over }, { query, locale: 'en-XA' })
    await expect.element(page.getByTestId('organise-title')).toBeVisible()
    return untranslatedWords(visibleText(document.body), NAMES)
  }

  it.each(PROBLEMS)('translates the page with a run waiting for %s', async (problem) => {
    expect(await words({ run: run({ state: 'paused', problem, failed: 2 }), settled: 2, clearable: true })).toEqual([])
  })

  it.each([...ORGANISE_DONE, ...ORGANISE_ERRORS])('translates the notice %s', async (notice) => {
    const kind = (ORGANISE_ERRORS as readonly string[]).includes(notice) ? 'error' : 'status'
    expect(await words({ run: run() }, `?${kind}=${notice}&count=2`)).toEqual([])
    await expect.element(page.getByTestId('organise-notice')).toBeVisible()
  })
})
