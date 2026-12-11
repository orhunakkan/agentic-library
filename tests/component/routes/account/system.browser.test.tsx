import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/system'
import type { TaskStatusView } from '~/shared/system/tasks'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

/** What getSystemPage sends: each scheduled task, with its last runs. */
type SystemAnswer = Awaited<ReturnType<typeof import('~/server/account-functions').getSystemPage>>

const server = vi.hoisted(() => ({ getSystemPage: vi.fn<() => Promise<SystemAnswer>>() }))
vi.mock('~/server/account-functions', () => server)

const HOUR = 60 * 60 * 1000

const SWEEPS: TaskStatusView = {
  name: 'sweeps',
  everyMs: HOUR,
  health: 'late',
  lastSucceededAt: '2026-12-10T06:00:00.000Z',
  lastFailedAt: '2026-12-10T11:00:00.000Z',
  lastError: 'Error: could not sweep sessions\n    at sweepExpired (tasks.ts:52:7)',
  runs: 6,
  failures: 2,
}
const FEEDS: TaskStatusView = {
  name: 'feeds',
  everyMs: 2 * 60 * 1000,
  health: 'ok',
  lastSucceededAt: '2026-12-10T11:58:00.000Z',
  lastFailedAt: null,
  lastError: null,
  runs: 300,
  failures: 0,
}
const WAITING: TaskStatusView = { ...FEEDS, health: 'waiting', lastSucceededAt: null, runs: 0 }

const AUDITOR: TestRouteContext = { viewer: { username: 'reader', role: 'auditor' } }

function openSystem(tasks: TaskStatusView[], context: TestRouteContext = AUDITOR) {
  server.getSystemPage.mockResolvedValue({ tasks })
  return mountRoute(Route, '/account/system', { sourceUrl: null }, { context })
}

const task = (name: string) => page.getByTestId('system-task').and(page.getByRole('region', { name }))

describe('the System page', () => {
  it('shows a failing task’s error and flags it as late, beside a task that runs', async () => {
    await openSystem([SWEEPS, FEEDS])
    await expect.element(page.getByTestId('system-title')).toHaveTextContent('System')
    const sweeps = task('Clean-up')
    await expect.element(sweeps.getByTestId('system-task-health')).toHaveTextContent('No success in 3 hours')
    await expect.element(sweeps.getByTestId('system-task-error')).toMatchTextContent(/could not sweep sessions/)
    await expect.element(sweeps.getByText('6 runs, 2 failed')).toBeVisible()
    const feeds = task('Feeds')
    await expect.element(feeds.getByTestId('system-task-health')).toHaveTextContent('Running')
    await expect.element(feeds.getByTestId('system-task-error')).not.toBeInTheDocument()
    await expect.element(feeds.getByText('Never', { exact: true })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('says a task that has only failed is failing, with no success yet', async () => {
    await openSystem([{ ...SWEEPS, health: 'failing', lastSucceededAt: null, runs: 1, failures: 1 }])
    await expect
      .element(task('Clean-up').getByTestId('system-task-health'))
      .toHaveTextContent('Failing, no success yet')
  })

  it('says a task hasn’t run yet', async () => {
    await openSystem([WAITING])
    await expect.element(task('Feeds').getByTestId('system-task-health')).toHaveTextContent('Not run yet')
  })

  it.each([
    ['an auditor', 'auditor', true],
    ['an admin', 'admin', true],
    ['a member', 'member', false],
  ] as const)('is an account tab for %s: %s', async (_who, role, shown) => {
    await openSystem([FEEDS], { viewer: { username: 'someone', role } })
    const tabs = page
      .getByTestId('account-tab')
      .elements()
      .map((tab) => tab.getAttribute('data-key'))
    expect(tabs.includes('system')).toBe(shown)
  })
})

/** Every state a task can be in, with one run and with many. */
const SYSTEM_STATES: [string, TaskStatusView[]][] = [
  ['late, with an error, beside one running', [SWEEPS, FEEDS]],
  ['failing, after one run', [{ ...SWEEPS, health: 'failing', lastSucceededAt: null, runs: 1, failures: 1 }]],
  ['not run yet', [{ ...FEEDS, health: 'waiting', lastSucceededAt: null, runs: 0 }]],
]

/**
 * The page's text with each run's time written as its ISO timestamp: those times are in the zone of whoever renders
 * them, which differs between machines, and the account pages' own tests check how they're written.
 */
function systemText(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('[data-testid="system-task"] time'))
    time.textContent = time.dateTime
  return visibleText(document.body)
}

describe('the System page’s text', () => {
  it.each(SYSTEM_STATES)('reads in English as it did before translation: %s', async (_state, tasks) => {
    const router = await openSystem(tasks)
    await expect.element(page.getByTestId('system-title')).toBeVisible()
    expect({ title: pageTitle(router), text: systemText() }).toMatchSnapshot()
  })

  it.each(SYSTEM_STATES)('leaves no English in the pseudo-locale: %s', async (_state, tasks) => {
    const router = await openSystem(tasks, { ...AUDITOR, locale: 'en-XA' })
    await expect.element(page.getByTestId('system-title')).toBeVisible()
    for (const time of document.querySelectorAll<HTMLTimeElement>('time')) time.textContent = time.dateTime
    /** A task's last error is what the task threw, kept as it was, in English or not. */
    for (const error of document.querySelectorAll('[data-testid="system-task-error"]')) error.textContent = ''
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
  it('writes a thousand runs or more without grouping, as it did before translation', async () => {
    await openSystem([{ ...FEEDS, runs: 1440, failures: 1200 }])
    await expect.element(page.getByTestId('system-title')).toBeVisible()
    expect(visibleText(document.body)).toContain('1440 runs, 1200 failed')
  })
})
