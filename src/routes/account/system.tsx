import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { AccountPage, DateTime, LocalDate, mutedText, Section } from '~/client/features/account/ui'
import { everyText, healthText, runsText, TASK_TEXT } from '~/client/features/admin/task-text'
import { byteSize } from '~/client/lib/byte-size'
import { cn } from '~/client/lib/cn'
import { getSystemPage } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { formatNumber } from '~/shared/i18n/intl-format'
import { SITE_NAME } from '~/shared/lib/site'
import type {
  LibraryTotals,
  ReaderTotals,
  RequestTotals,
  ServerOverview,
  ServerRequests,
  StorageTotals,
} from '~/shared/system/overview'
import type { TaskHealth, TaskStatusView } from '~/shared/system/tasks'

export const Route = createFileRoute('/account/system')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/system' } })
  },
  loader: () => getSystemPage(),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`System`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: SystemScreen,
})

const HEALTH_TONE: Record<TaskHealth, string> = {
  ok: 'bg-hue-lime/15 text-hue-lime-ink',
  late: 'bg-red-600/10 text-red-700 dark:text-red-300',
  failing: 'bg-red-600/10 text-red-700 dark:text-red-300',
  waiting: 'bg-panel text-muted',
}

function When({ iso }: { iso: string | null }) {
  const { t } = useLingui()
  return iso ? <DateTime iso={iso} /> : t`Never`
}

function TaskSection({ task }: { task: TaskStatusView }) {
  const { t, i18n } = useLingui()
  const titleId = `task-${task.name}-title`
  const text = TASK_TEXT[task.name]
  return (
    <section
      aria-labelledby={titleId}
      data-testid="system-task"
      data-key={task.name}
      className="mt-6 rounded-[22px] border border-line bg-surface p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={titleId} className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink">
          {t(text.title)}
        </h3>
        <span
          data-testid="system-task-health"
          className={cn(
            'inline-flex rounded-full px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap',
            HEALTH_TONE[task.health],
          )}
        >
          {t(healthText(i18n.locale, task))}
        </span>
      </div>
      <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-muted">
        {t(text.about)} {t(everyText(i18n.locale, task.everyMs))}
      </p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-[15px]">
        <dt className="text-muted">{t`Last success`}</dt>
        <dd className="text-ink">
          <When iso={task.lastSucceededAt} />
        </dd>
        <dt className="text-muted">{t`Last failure`}</dt>
        <dd className="text-ink">
          <When iso={task.lastFailedAt} />
        </dd>
        <dt className="text-muted">{t`Runs`}</dt>
        <dd className="text-ink">{t(runsText(i18n.locale, task.runs, task.failures))}</dd>
      </dl>
      {task.lastError && (
        <>
          <p className="mt-4 text-[14px] font-medium text-ink">{t`Last error`}</p>
          <pre
            data-testid="system-task-error"
            className="mt-2 rounded-[12px] bg-panel p-3 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-ink"
          >
            {task.lastError}
          </pre>
        </>
      )}
    </section>
  )
}

/** A row of a section's list: its term, what it says, and whether it is a part of the row above it. */
type Row = [term: string, value: ReactNode, part?: boolean]

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-[15px]">
      {rows.map(([term, value, part]) => (
        <div key={term} className="contents">
          <dt className={cn('text-muted', part && 'pl-4')}>{term}</dt>
          <dd className="text-ink tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** What a section of totals says when its group couldn't be counted. */
function Uncounted() {
  const { t } = useLingui()
  return <p className={mutedText}>{t`Couldn’t be counted just now. Folio’s log says why.`}</p>
}

function ReadersRows({ readers }: { readers: ReaderTotals }) {
  const { t, i18n } = useLingui()
  const count = (n: number) => formatNumber(i18n.locale, n)
  return (
    <>
      <Rows
        rows={[
          [t`Accounts`, count(readers.accounts)],
          [t`Admins`, count(readers.admins)],
          [t`Auditors`, count(readers.auditors)],
          [t`Disabled`, count(readers.disabled)],
          [t`New in the last 30 days`, count(readers.newIn30Days)],
          [t`Active in the last 24 hours`, count(readers.activeIn24Hours)],
          [t`Active in the last 7 days`, count(readers.activeIn7Days)],
        ]}
      />
      <p className={cn(mutedText, 'mt-4')}>
        {t`Readers signed in with a browser. Apps that use an access token or an e-reader key aren’t counted.`}
      </p>
    </>
  )
}

function LibraryRows({ library }: { library: LibraryTotals }) {
  const { t, i18n } = useLingui()
  const count = (n: number) => formatNumber(i18n.locale, n)
  return (
    <Rows
      rows={[
        [t`Books`, count(library.books)],
        [t`Audiobooks`, count(library.audiobooks)],
        [t`Articles`, count(library.articles)],
        [t`Notes`, count(library.notes)],
      ]}
    />
  )
}

function StorageRows({ storage }: { storage: StorageTotals }) {
  const { t, i18n } = useLingui()
  const size = (bytes: number) => byteSize(i18n, bytes)
  const { parts, audio } = storage
  return (
    <Rows
      rows={[
        [t`Database`, size(storage.database)],
        [t`Text of books and articles`, size(parts.text), true],
        [t`Search index`, size(parts.search), true],
        [t`Pictures and covers`, size(parts.pictures), true],
        [t`Notes`, size(parts.notes), true],
        [t`Activity log`, size(parts.activity), true],
        [t`Everything else`, size(parts.other), true],
        ...(audio
          ? ([
              [t`Audiobooks`, size(audio.bytes)],
              [t`Free on the audiobooks’ disk`, audio.free === null ? t`Unknown` : size(audio.free)],
            ] satisfies Row[])
          : []),
      ]}
    />
  )
}

const DAY_MS = 24 * 60 * 60 * 1000

function RequestsTable({ requests }: { requests: ServerRequests }) {
  const { t, i18n } = useLingui()
  const { since } = requests
  if (since === null) return <p className={mutedText}>{t`Nothing counted yet. Totals are saved every minute.`}</p>
  const count = (n: number) => formatNumber(i18n.locale, n)
  const kinds: [string, keyof RequestTotals][] = [
    [t`Requests`, 'requests'],
    [t`Failed`, 'errors'],
    [t`Took over a second`, 'slow'],
  ]
  const cell = 'py-1.5 pl-8 text-right font-normal'
  return (
    <>
      <table aria-labelledby="system-requests-title" className="text-[15px]">
        <thead>
          <tr>
            <td />
            <th scope="col" className={cn(cell, 'text-muted')}>
              {t`Last 24 hours`}
            </th>
            <th scope="col" className={cn(cell, 'text-muted')}>
              {t`Last 30 days`}
            </th>
          </tr>
        </thead>
        <tbody>
          {kinds.map(([label, kind]) => (
            <tr key={kind}>
              <th scope="row" className="py-1.5 text-left font-normal text-muted">
                {label}
              </th>
              <td className={cn(cell, 'text-ink tabular-nums')}>{count(requests.day[kind])}</td>
              <td className={cn(cell, 'text-ink tabular-nums')}>{count(requests.month[kind])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {Date.parse(since) > Date.now() - 30 * DAY_MS && (
        <p data-testid="system-requests-since" className={cn(mutedText, 'mt-4')}>
          <Trans>
            Counted since <LocalDate iso={since} />.
          </Trans>
        </p>
      )}
    </>
  )
}

/** The site's totals, above the tasks: each group, or a line saying it couldn't be counted. */
function Overview({ overview }: { overview: ServerOverview }) {
  const { t } = useLingui()
  const { readers, library, storage, requests } = overview
  return (
    <>
      <Section id="system-readers" data-testid="system-readers" title={t`Readers`}>
        {readers ? <ReadersRows readers={readers} /> : <Uncounted />}
      </Section>
      <Section id="system-library" data-testid="system-library" title={t`Library`}>
        {library ? <LibraryRows library={library} /> : <Uncounted />}
      </Section>
      <Section id="system-storage" data-testid="system-storage" title={t`Storage`}>
        {storage ? <StorageRows storage={storage} /> : <Uncounted />}
      </Section>
      <Section id="system-requests" data-testid="system-requests" title={t`Requests`}>
        {requests ? <RequestsTable requests={requests} /> : <Uncounted />}
      </Section>
    </>
  )
}

function SystemScreen() {
  const { tasks, overview } = Route.useLoaderData()
  const { t } = useLingui()
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`System`}
      titleTestId="system-title"
      lead={t`What this Folio holds, how it’s running, and what it does on its own. Totals are for the whole site.`}
      nav
    >
      <Overview overview={overview} />
      <section aria-labelledby="system-tasks-title" className="mt-10">
        <h2 id="system-tasks-title" className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">
          {t`Scheduled tasks`}
        </h2>
        <p className={cn(mutedText, 'mt-2')}>{t`A task is late when it hasn’t succeeded in three of its intervals.`}</p>
        {tasks.map((task) => (
          <TaskSection key={task.name} task={task} />
        ))}
      </section>
    </AccountPage>
  )
}
