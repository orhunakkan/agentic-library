import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/repos/index'
import type { ReposState } from '~/shared/github-repos/contract'
import { repoView } from '../../../../fixtures/offline-repos'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountRoute } from '../../../../support/client/router'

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
