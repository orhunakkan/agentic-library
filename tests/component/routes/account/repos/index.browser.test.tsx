import '~/client/styles/app.css'
import type { AnyRouter } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ReposPage } from '~/client/features/github-repos/ReposPage'
import { Route } from '~/routes/account/repos/index'
import type { ReposState, RepoView } from '~/shared/github-repos/contract'
import { repoView } from '../../../../fixtures/offline-repos'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt, mountRoute, type TestRouteContext } from '../../../../support/client/router'

const server = vi.hoisted(() => ({ getRepos: vi.fn<() => Promise<ReposState>>() }))
vi.mock('~/server/account-functions', () => server)

const SECOND = repoView({
  id: '8e5d2f3b-4c6a-4b7e-9f0a-1b2c3d4e5f6a',
  owner: 'folio-test',
  name: 'notes',
  description: 'Another fixture repository.',
  ref: 'v1.0.0',
  refKind: 'tag',
})

beforeEach(() => {
  server.getRepos.mockResolvedValue({ state: 'ready', repos: [repoView(), SECOND] })
})

const open = () =>
  mountRoute(Route, '/account/repos/', { sourceUrl: null }, { context: { viewer: { username: 'ada' } } })

describe('/account/repos', () => {
  it('lists the reader’s repositories under the page’s heading, with the form to add one', async () => {
    await open()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Repositories' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'folio-test/sample' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'folio-test/notes' })).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Repository address' })).toBeVisible()
  })

  it('has no accessibility problems', async () => {
    await open()
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'folio-test/notes' })).toBeVisible()
    await expectNoAxeViolations()
  })
})

/** An hour in milliseconds, for check times a fixed span before now, so “checked … ago” reads the same on each run. */
const HOUR = 3_600_000
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()

/**
 * The repositories the text tests show, one of each kind of version: the default branch, a tag, a commit, and one
 * GitHub no longer shows. Owners, names and descriptions are accented, so data never reads as English left
 * untranslated in the pseudo-locale.
 */
const TEXT_REPOS = [
  repoView({ owner: 'fōliō-tēst', name: 'sāmplē', description: 'Ā fīxtūrē rēpōsītōry.', checkedAt: hoursAgo(3) }),
  repoView({
    id: '8e5d2f3b-4c6a-4b7e-9f0a-1b2c3d4e5f6a',
    owner: 'fōliō-tēst',
    name: 'nōtēs',
    description: null,
    ref: 'v1.0.0',
    refKind: 'tag',
    checkedAt: hoursAgo(26),
  }),
  repoView({
    id: '9f6e3a4c-5d7b-4c8f-8a1b-2c3d4e5f6a7b',
    owner: 'ōthēr',
    name: 'pīnnēd',
    description: null,
    ref: 'abcdef1234567890abcdef1234567890abcdef12',
    refKind: 'commit',
    checkedAt: new Date(Date.now() - 20_000).toISOString(),
    goneAt: '2026-12-01T00:00:00.000Z',
  }),
]

/** An answer of a repository endpoint, as `src/server/github-repos/actions.ts` sends it. */
const repoAnswer = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The repository endpoints answer every request with `body`, at `status`. */
const answerWith = (status: number, body: Record<string, unknown>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => repoAnswer(status, body))

/** Opens the page with `state` from the loader, as `ada`, in the context's locale. */
async function openWith(state: ReposState, context: TestRouteContext): Promise<AnyRouter> {
  server.getRepos.mockResolvedValue(state)
  const router = await mountRoute(
    Route,
    '/account/repos/',
    { sourceUrl: null },
    { context: { viewer: { username: 'ādā' }, ...context } },
  )
  await expect.element(page.getByTestId('repos-title')).toBeVisible()
  return router
}

const listed = (context: TestRouteContext) => openWith({ state: 'ready', repos: TEXT_REPOS }, context)

/** Opens the list, then takes `steps` on it. */
async function listedThen(context: TestRouteContext, steps: () => Promise<void>): Promise<AnyRouter> {
  const router = await listed(context)
  await steps()
  return router
}

/** Pastes `url` in the add form and sends it. */
async function addRepo(url: string) {
  await page.getByTestId('repos-url').fill(url)
  await page.getByTestId('repos-add').click()
  await expect.element(page.getByTestId('repos-add-error')).toBeVisible()
}

const firstCard = () => page.getByTestId('repo-card').first()

/** Every state of the Repositories page, each reached as a reader reaches it. */
const REPOS_STATES: [string, (context: TestRouteContext) => Promise<AnyRouter>][] = [
  ['a list of repositories', listed],
  ['no repositories yet', (context) => openWith({ state: 'ready', repos: [] }, context)],
  ['signed out', (context) => openWith({ state: 'signed_out' }, context)],
  ['GitHub unavailable', (context) => openWith({ state: 'unavailable' }, context)],
  ['an address that isn’t one', (context) => listedThen(context, () => addRepo('nōt ā ūrl'))],
  ['an address off GitHub', (context) => listedThen(context, () => addRepo('https://ēxāmplē.ōrg/ā/b'))],
  [
    'a repository already added',
    (context) =>
      listedThen(context, async () => {
        answerWith(409, { error: 'exists', id: TEXT_REPOS[0]?.id })
        await addRepo('https://github.com/folio-test/sample')
        await expect.element(page.getByTestId('repos-open-existing')).toBeVisible()
      }),
  ],
  [
    'GitHub unreachable while adding',
    (context) =>
      listedThen(context, async () => {
        answerWith(502, { error: 'unavailable' })
        await addRepo('https://github.com/folio-test/other')
        await expect.element(page.getByTestId('repos-add-retry')).toBeVisible()
      }),
  ],
  [
    'GitHub busy while adding',
    (context) =>
      listedThen(context, async () => {
        answerWith(429, { error: 'busy', retryAt: null })
        await addRepo('https://github.com/folio-test/other')
      }),
  ],
  [
    'the most repositories',
    (context) =>
      listedThen(context, async () => {
        answerWith(409, { error: 'quota' })
        await addRepo('https://github.com/folio-test/other')
      }),
  ],
  [
    'a repository updated',
    (context) =>
      listedThen(context, async () => {
        answerWith(200, { repo: { ...TEXT_REPOS[0], commit: 'c'.repeat(40) }, changed: true })
        await firstCard().getByTestId('repo-refresh').click()
        await expect.element(page.getByTestId('repo-refreshed')).toBeVisible()
      }),
  ],
  [
    'a repository already up to date',
    (context) =>
      listedThen(context, async () => {
        answerWith(200, { repo: TEXT_REPOS[0], changed: false })
        await firstCard().getByTestId('repo-refresh').click()
        await expect.element(page.getByTestId('repo-refreshed')).toBeVisible()
      }),
  ],
  [
    'a refresh that failed',
    (context) =>
      listedThen(context, async () => {
        answerWith(500, { error: 'failed' })
        await firstCard().getByTestId('repo-refresh').click()
        await expect.element(page.getByTestId('repo-error')).toBeVisible()
      }),
  ],
  [
    'removing a repository',
    (context) =>
      listedThen(context, async () => {
        await firstCard().getByTestId('repo-remove').click()
        await expect.element(page.getByRole('dialog')).toBeVisible()
      }),
  ],
  [
    'a removal that failed',
    (context) =>
      listedThen(context, async () => {
        answerWith(401, { error: 'signed_out' })
        await firstCard().getByTestId('repo-remove').click()
        await page.getByTestId('repo-remove-confirm').click()
        await expect.element(page.getByTestId('repo-remove-error')).toBeVisible()
      }),
  ],
]

/** The page offline, from this device's downloads: some, or none. */
const OFFLINE_STATES: [string, RepoView[]][] = [
  ['offline, with downloads', TEXT_REPOS.slice(0, 2)],
  ['offline, with no downloads', []],
]

/**
 * The page's text without the check time's tooltip, the full date and time: it is in the zone of whoever renders it,
 * which differs between machines, and the check time itself is a moment before each run. Its own test checks it.
 */
function reposText(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time[title]')) time.removeAttribute('title')
  return visibleText(document.body)
}

describe('the Repositories page’s text', () => {
  it.each(REPOS_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    const router = await show({})
    expect({ title: pageTitle(router), text: reposText() }).toMatchSnapshot()
  })

  it.each(OFFLINE_STATES)('reads in English as it did before translation: %s', async (_state, repos) => {
    await mountAt('/account/repos', <ReposPage state={{ state: 'ready', repos }} offline />)
    await expect.element(page.getByTestId('repos-offline')).toBeVisible()
    expect(reposText()).toMatchSnapshot()
  })

  it.each(REPOS_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    const router = await show({ locale: 'en-XA' })
    expect(untranslatedWords([pageTitle(router), ...reposText()], ALLOWED)).toEqual([])
  })

  it.each(OFFLINE_STATES)('leaves no English in the pseudo-locale: %s', async (_state, repos) => {
    await mountAt('/account/repos', <ReposPage state={{ state: 'ready', repos }} offline />, { locale: 'en-XA' })
    await expect.element(page.getByTestId('repos-offline')).toBeVisible()
    expect(untranslatedWords(reposText(), ALLOWED)).toEqual([])
  })

  it('writes a check time’s tooltip in the page’s locale', async () => {
    await listed({ locale: 'en-XA' })
    const checked = TEXT_REPOS[0]?.checkedAt ?? ''
    await expect
      .element(page.getByTestId('repo-card').first().getByRole('time'))
      .toHaveAttribute('title', new Date(checked).toLocaleString('en-XA'))
  })
})

/**
 * Words that stay as they are in every language: the names of Folio and GitHub, the example address the page shows
 * (https://github.com/addyosmani/agent-skills), and the fixtures' data that can't be accented: the default branch and
 * a commit's letters.
 */
const ALLOWED = [
  'Folio',
  'GitHub',
  'https',
  'github',
  'com',
  'addyosmani',
  'agent',
  'skills',
  'main',
  'abcdef',
  'ccccccc',
]
