import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/system'
import type { BackupStatus, ServerOverview, ServerRequests, StorageTotals } from '~/shared/system/overview'
import type { TaskStatusView } from '~/shared/system/tasks'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'
import { timesAsIso } from '../../../support/client/text-states'

/** What getSystemPage sends: each scheduled task, with its last runs. */
type SystemAnswer = Awaited<ReturnType<typeof import('~/server/account-functions').getSystemPage>>

const server = vi.hoisted(() => ({ getSystemPage: vi.fn<() => Promise<SystemAnswer>>() }))
vi.mock('~/server/account-functions', () => server)

const HOUR = 60 * 60 * 1000
const MB = 1024 * 1024
const GB = 1024 * MB

const STORAGE: StorageTotals = {
  database: 2 * GB,
  parts: { text: 900 * MB, search: 300 * MB, pictures: 500 * MB, notes: 100 * MB, activity: 50 * MB, other: 198 * MB },
  audio: { bytes: 12 * GB, free: 80 * GB },
}
/** Requests counted for longer than 30 days. */
const REQUESTS: ServerRequests = {
  day: { requests: 48210, errors: 3, slow: 12 },
  month: { requests: 1302400, errors: 41, slow: 380 },
  since: '2026-09-01T00:00:00.000Z',
}
/** A site with every total counted, audiobooks on. */
const OVERVIEW: ServerOverview = {
  readers: {
    accounts: 1240,
    admins: 2,
    auditors: 1,
    disabled: 3,
    newIn30Days: 12,
    activeIn24Hours: 8,
    activeIn7Days: 40,
  },
  library: { books: 5321, audiobooks: 14, articles: 230, notes: 77 },
  storage: STORAGE,
  requests: REQUESTS,
  backups: {
    state: 'ok',
    lastSuccessAt: '2026-12-10T03:10:00.000Z',
    lastRestoreCheckAt: '2026-12-07T04:00:00.000Z',
  },
}
const UNCOUNTED: ServerOverview = {
  readers: null,
  library: null,
  storage: null,
  requests: null,
  backups: { state: 'off', lastSuccessAt: null, lastRestoreCheckAt: null },
}
/** Audiobooks off, no request written yet, and the backup late. */
const NO_AUDIOBOOKS: ServerOverview = {
  ...OVERVIEW,
  storage: { ...STORAGE, audio: null },
  requests: { ...REQUESTS, since: null },
  backups: { state: 'late', lastSuccessAt: '2026-12-01T03:10:00.000Z', lastRestoreCheckAt: null },
}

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

function openSystem(tasks: TaskStatusView[], context: TestRouteContext = AUDITOR, overview = OVERVIEW) {
  server.getSystemPage.mockResolvedValue({ tasks, overview })
  return mountRoute(Route, '/account/system', { sourceUrl: null }, { context })
}

const task = (name: string) => page.getByTestId('system-task').and(page.getByRole('region', { name }))

/** A section's rows, each as its term and what it says. */
const rows = (testId: string) =>
  [...document.querySelectorAll(`[data-testid="${testId}"] dt`)].map((term) => [
    term.textContent,
    term.nextElementSibling?.textContent,
  ])

describe('the System page’s totals', () => {
  it('shows the site’s readers, library and storage above the scheduled tasks', async () => {
    await openSystem([FEEDS])
    await expect.element(page.getByRole('region', { name: 'Readers' })).toBeVisible()
    expect(rows('system-readers')).toEqual([
      ['Accounts', '1,240'],
      ['Admins', '2'],
      ['Auditors', '1'],
      ['Disabled', '3'],
      ['New in the last 30 days', '12'],
      ['Active in the last 24 hours', '8'],
      ['Active in the last 7 days', '40'],
    ])
    expect(rows('system-library')).toEqual([
      ['Books', '5,321'],
      ['Audiobooks', '14'],
      ['Articles', '230'],
      ['Notes', '77'],
    ])
    expect(rows('system-storage')).toEqual([
      ['Database', '2 GB'],
      ['In the database: Text of books and articles', '900 MB'],
      ['In the database: Search index', '300 MB'],
      ['In the database: Pictures and covers', '500 MB'],
      ['In the database: Notes', '100 MB'],
      ['In the database: Activity log', '50 MB'],
      ['In the database: Everything else', '198 MB'],
      ['Audiobooks', '12 GB'],
      ['Free on the audiobooks’ disk', '80 GB'],
    ])
    const headings = page
      .getByRole('heading', { level: 2 })
      .elements()
      .map((heading) => heading.textContent)
    expect(headings).toEqual(['Readers', 'Library', 'Storage', 'Requests', 'Backups', 'Scheduled tasks'])
    await expect.element(page.getByRole('heading', { level: 3, name: 'Feeds' })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('leaves the audiobooks out of storage when they are off', async () => {
    await openSystem([FEEDS], AUDITOR, NO_AUDIOBOOKS)
    await expect.element(page.getByTestId('system-storage')).toBeVisible()
    expect(rows('system-storage').map(([term]) => term)).not.toContain('Audiobooks')
    expect(rows('system-storage').map(([term]) => term)).not.toContain('Free on the audiobooks’ disk')
  })

  it('says the free space is unknown when the audiobooks’ disk couldn’t be read', async () => {
    await openSystem([FEEDS], AUDITOR, {
      ...OVERVIEW,
      storage: { ...STORAGE, audio: { bytes: 0, free: null } },
    })
    await expect.element(page.getByTestId('system-storage')).toBeVisible()
    expect(rows('system-storage').slice(-2)).toEqual([
      ['Audiobooks', '0 KB'],
      ['Free on the audiobooks’ disk', 'Unknown'],
    ])
  })

  it('says a group couldn’t be counted, and still shows the others and the tasks', async () => {
    await openSystem([FEEDS], AUDITOR, { ...OVERVIEW, library: null })
    await expect
      .element(page.getByTestId('system-library'))
      .toHaveTextContent('LibraryCouldn’t be counted just now. Folio’s log says why.')
    expect(rows('system-readers')).toHaveLength(7)
    await expect.element(task('Feeds')).toBeVisible()
    await expectNoAxeViolations()
  })
})

/** The requests table's cells, a row each, its header first. */
const requestCells = () =>
  [...document.querySelectorAll('[data-testid="system-requests"] tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent),
  )

describe('the System page’s request totals', () => {
  it('shows the requests of the last day and month in a table', async () => {
    await openSystem([FEEDS])
    await expect.element(page.getByRole('table', { name: 'Requests' })).toBeVisible()
    expect(requestCells()).toEqual([
      ['', 'Last 24 hours', 'Last 30 days'],
      ['Requests', '48,210', '1,302,400'],
      ['Failed', '3', '41'],
      ['Took over a second', '12', '380'],
    ])
    await expect.element(page.getByTestId('system-requests-since')).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  it('says since when it has counted, when that is under 30 days', async () => {
    const since = new Date(Date.now() - 3 * 24 * HOUR).toISOString()
    await openSystem([FEEDS], AUDITOR, { ...OVERVIEW, requests: { ...REQUESTS, since } })
    await expect.element(page.getByTestId('system-requests-since')).toMatchTextContent(/^Counted since .+\.$/)
    await expect.element(page.getByTestId('system-requests-since').getByRole('time')).toHaveAttribute('datetime', since)
  })

  it('says nothing has been counted yet before the first write', async () => {
    await openSystem([FEEDS], AUDITOR, { ...OVERVIEW, requests: { ...REQUESTS, since: null } })
    await expect
      .element(page.getByTestId('system-requests'))
      .toHaveTextContent('RequestsNothing counted yet. Totals are saved every minute.')
    expect(requestCells()).toEqual([])
  })

  it('says the requests couldn’t be counted', async () => {
    await openSystem([FEEDS], AUDITOR, { ...OVERVIEW, requests: null })
    await expect
      .element(page.getByTestId('system-requests'))
      .toHaveTextContent('RequestsCouldn’t be counted just now. Folio’s log says why.')
  })
})

const backups = (status: BackupStatus) => openSystem([FEEDS], AUDITOR, { ...OVERVIEW, backups: status })
const backupsSection = () => page.getByTestId('system-backups')

describe('the System page’s backups', () => {
  it('gives the last backup and restore check, as the job reports them', async () => {
    await backups(OVERVIEW.backups)
    await expect.element(backupsSection().getByTestId('system-backups-state')).toHaveTextContent('Backed up')
    expect(rows('system-backups')).toEqual([
      ['Last backup', expect.any(String)],
      ['Last restore check', expect.any(String)],
    ])
    await expect
      .element(backupsSection().getByRole('time').first())
      .toHaveAttribute('datetime', '2026-12-10T03:10:00.000Z')
    await expect
      .element(backupsSection().getByText('As the backup job reports it. Folio doesn’t open the backup.'))
      .toBeVisible()
    await expectNoAxeViolations()
  })

  it('flags a late backup, and says never for a restore check that hasn’t run', async () => {
    await backups({ state: 'late', lastSuccessAt: '2026-12-01T03:10:00.000Z', lastRestoreCheckAt: null })
    await expect
      .element(backupsSection().getByTestId('system-backups-state'))
      .toHaveTextContent('No backup in 26 hours')
    expect(rows('system-backups')).toEqual([
      ['Last backup', expect.any(String)],
      ['Last restore check', 'Never'],
    ])
    await expectNoAxeViolations()
  })

  it.each([
    [
      'off',
      'Not set up',
      'Folio doesn’t know about this server’s backups. The README’s Backups section says how to set them up and show them here.',
    ],
    ['unreadable', 'Can’t be read', 'Folio can’t read the folder in BACKUP_STATUS_DIR.'],
    ['none', 'Not reported yet', 'No backup has reported yet.'],
  ] as const)('says what it knows when the backups are %s', async (state, badge, text) => {
    await backups({ state, lastSuccessAt: null, lastRestoreCheckAt: null })
    await expect.element(backupsSection().getByTestId('system-backups-state')).toHaveTextContent(badge)
    await expect.element(backupsSection().getByText(text)).toBeVisible()
    expect(rows('system-backups')).toEqual([])
    await expect.element(backupsSection().getByText(/As the backup job reports it/)).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  it('gives a restore check that reported before any backup', async () => {
    await backups({ state: 'none', lastSuccessAt: null, lastRestoreCheckAt: '2026-12-07T04:00:00.000Z' })
    await expect.element(backupsSection().getByText('No backup has reported yet.')).toBeVisible()
    expect(rows('system-backups')).toEqual([
      ['Last backup', 'Never'],
      ['Last restore check', expect.any(String)],
    ])
  })
})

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

/** Every state a task can be in, with one run and with many, and the totals counted, not counted and without audio. */
const SYSTEM_STATES: [string, TaskStatusView[], ServerOverview][] = [
  ['late, with an error, beside one running', [SWEEPS, FEEDS], OVERVIEW],
  [
    'failing, after one run',
    [{ ...SWEEPS, health: 'failing', lastSucceededAt: null, runs: 1, failures: 1 }],
    NO_AUDIOBOOKS,
  ],
  ['not run yet, nothing counted', [{ ...FEEDS, health: 'waiting', lastSucceededAt: null, runs: 0 }], UNCOUNTED],
]

/**
 * The page's text with each run's and backup's time written as its ISO timestamp: those times are in the zone of whoever renders
 * them, which differs between machines, and the account pages' own tests check how they're written.
 */
function systemText(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>(
    '[data-testid="system-task"] time, [data-testid="system-backups"] time',
  ))
    time.textContent = time.dateTime
  return visibleText(document.body)
}

describe('the System page’s text', () => {
  it.each(SYSTEM_STATES)('reads in English as it did before translation: %s', async (_state, tasks, overview) => {
    const router = await openSystem(tasks, AUDITOR, overview)
    await expect.element(page.getByTestId('system-title')).toBeVisible()
    expect({ title: pageTitle(router), text: systemText() }).toMatchSnapshot()
  })

  it.each(SYSTEM_STATES)('leaves no English in the pseudo-locale: %s', async (_state, tasks, overview) => {
    const router = await openSystem(tasks, { ...AUDITOR, locale: 'en-XA' }, overview)
    await expect.element(page.getByTestId('system-title')).toBeVisible()
    timesAsIso()
    /** A task's last error is what the task threw, kept as it was, in English or not. */
    for (const error of document.querySelectorAll('[data-testid="system-task-error"]')) error.textContent = ''
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
  it('leaves no English in the pseudo-locale where it says since when requests were counted', async () => {
    const since = new Date(Date.now() - 3 * 24 * HOUR).toISOString()
    const requests = { ...REQUESTS, since }
    await openSystem([FEEDS], { ...AUDITOR, locale: 'en-XA' }, { ...OVERVIEW, requests })
    await expect.element(page.getByTestId('system-requests-since')).toBeVisible()
    timesAsIso()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })

  it.each(['unreadable', 'none'] as const)(
    'leaves no English in the pseudo-locale when the backups are %s',
    async (state) => {
      const backups: BackupStatus = { state, lastSuccessAt: null, lastRestoreCheckAt: null }
      await openSystem([FEEDS], { ...AUDITOR, locale: 'en-XA' }, { ...OVERVIEW, backups })
      await expect.element(page.getByTestId('system-backups-state')).toBeVisible()
      /** The setting's name is the same in every language. */
      expect(untranslatedWords(visibleText(document.body), ['Folio', 'BACKUP', 'STATUS', 'DIR'])).toEqual([])
    },
  )

  it('writes a thousand runs or more without grouping, as it did before translation', async () => {
    await openSystem([{ ...FEEDS, runs: 1440, failures: 1200 }])
    await expect.element(page.getByTestId('system-title')).toBeVisible()
    expect(visibleText(document.body)).toContain('1440 runs, 1200 failed')
  })
})
