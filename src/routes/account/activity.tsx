import { createFileRoute, Link, redirect, useNavigate, useRouteContext } from '@tanstack/react-router'
import type { FormEvent } from 'react'
import { AccountPage, Button, DateTime, Notice, TextField } from '~/client/features/account/ui'
import { getActivityPage } from '~/server/account-functions'
import type { ActivityEventView } from '~/shared/activity/contract'
import { AUDIT_EVENTS, EVENT_GROUPS } from '~/shared/activity/events'
import {
  ACTIVITY_EXPORT_MAX,
  type ActivityFilter,
  IP_MAX,
  isFiltering,
  parseActivityFilter,
} from '~/shared/activity/filter'
import { SITE_NAME } from '~/shared/lib/site'
import { can } from '~/shared/permissions'

const ACTION = '/account/activity'

export const Route = createFileRoute('/account/activity')({
  validateSearch: (search: Record<string, unknown>): ActivityFilter => parseActivityFilter(search),
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: ACTION } })
  },
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getActivityPage({ data: deps }),
  head: () => ({ meta: [{ title: `Activity | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: ActivityScreen,
})

const IP_PROBLEM_ID = 'activity-ip-problem'

/**
 * The download of what `filter` matches, from the newest event whatever page is open. A plain link, without `download`,
 * so a refusal the server answers in words is shown rather than saved.
 */
function csvHref({ after: _, ...filter }: ActivityFilter): string {
  const query = new URLSearchParams(Object.entries(filter).filter((entry): entry is [string, string] => !!entry[1]))
  return `${ACTION}.csv${query.size > 0 ? `?${query}` : ''}`
}

const selectClass =
  'mt-2 h-12 w-full rounded-xl border border-line bg-page px-3 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'

/**
 * The filters, as a GET form to this page, so they work without JavaScript; with it, the form's fields become the
 * URL's search without a reload. Keyed by the filter, so Clear filters and Back reset the fields.
 */
function Filters({ filter, problem }: { filter: ActivityFilter; problem: boolean }) {
  const navigate = useNavigate()
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    void navigate({ to: ACTION, search: parseActivityFilter(fields) })
  }
  return (
    <search className="mt-8 block">
      <form
        key={JSON.stringify(filter)}
        method="get"
        action={ACTION}
        onSubmit={submit}
        className="grid gap-4 rounded-[22px] border border-line bg-surface p-5 sm:grid-cols-2 lg:grid-cols-3"
      >
        <TextField
          label="Account"
          name="user"
          defaultValue={filter.user ?? ''}
          autoComplete="off"
          maxLength={32}
          data-testid="activity-user"
        />
        <div>
          <label htmlFor="activity-event" className="block text-[14px] font-medium text-ink">
            Event
          </label>
          <select id="activity-event" name="event" defaultValue={filter.event ?? ''} className={selectClass}>
            <option value="">Any event</option>
            <optgroup label="Groups">
              {EVENT_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {group}*
                </option>
              ))}
            </optgroup>
            <optgroup label="Events">
              {AUDIT_EVENTS.map((event) => (
                <option key={event} value={event}>
                  {event}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        <TextField
          label="IP address or range"
          name="ip"
          defaultValue={filter.ip ?? ''}
          placeholder="203.0.113.0/24"
          maxLength={IP_MAX}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={problem || undefined}
          aria-describedby={problem ? IP_PROBLEM_ID : undefined}
          data-testid="activity-ip"
        />
        <TextField label="From" name="from" type="date" defaultValue={filter.from ?? ''} data-testid="activity-from" />
        <TextField label="To" name="to" type="date" defaultValue={filter.to ?? ''} data-testid="activity-to" />
        <div className="flex items-end gap-4">
          <Button data-testid="activity-filter">Filter</Button>
          {isFiltering(filter) && (
            <Link to={ACTION} className="text-[15px] font-medium text-accent underline-offset-4 hover:underline">
              Clear filters
            </Link>
          )}
        </div>
      </form>
    </search>
  )
}

function Account({ username, linked }: { username: string | null; linked: boolean }) {
  if (!username) return <span className="text-muted">No account</span>
  if (!linked) return <>{username}</>
  return (
    <Link
      to="/account/users"
      hash={`user-${username}`}
      className="font-medium text-accent underline-offset-4 hover:underline"
    >
      {username}
    </Link>
  )
}

function Detail({ pairs }: { pairs: ActivityEventView['detail'] }) {
  if (pairs.length === 0) return <span className="text-muted">—</span>
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
      {pairs.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted">{key}</dt>
          <dd className="break-words text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const cell = 'px-3 py-2.5 align-top'

function EventsTable({ events, timeZone }: { events: ActivityEventView[]; timeZone: string }) {
  const { viewer } = useRouteContext({ from: '__root__' })
  const linked = viewer !== null && can(viewer.role, 'users.view')
  return (
    <section
      aria-label="Events"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a table wider than a phone scrolls, so a keyboard must reach it.
      tabIndex={0}
      className="mt-6 overflow-x-auto rounded-[22px] border border-line bg-surface focus-visible:ring-4 focus-visible:ring-accent/15 focus-visible:outline-none"
    >
      <table className="w-full min-w-[760px] text-left text-[14.5px]">
        <caption className="sr-only">Events, newest first. Times are in {timeZone}.</caption>
        <thead className="border-b border-line text-[13px] text-muted">
          <tr>
            <th scope="col" className="px-5 py-3 font-semibold">
              Time
            </th>
            <th scope="col" className="px-3 py-3 font-semibold">
              Account
            </th>
            <th scope="col" className="px-3 py-3 font-semibold">
              Event
            </th>
            <th scope="col" className="px-3 py-3 font-semibold">
              IP
            </th>
            <th scope="col" className="px-3 py-3 font-semibold">
              Detail
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {events.map((event) => (
            <tr key={event.id} data-testid="activity-event" data-key={event.id}>
              <td className="px-5 py-2.5 align-top whitespace-nowrap text-ink">
                <DateTime iso={event.at} timeZone={timeZone} />
              </td>
              <td className={cell}>
                <Account username={event.username} linked={linked} />
              </td>
              <td className={`${cell} font-mono text-[13.5px] text-ink`}>{event.event}</td>
              <td className={`${cell} font-mono text-[13.5px] whitespace-nowrap text-ink`}>
                {event.ip ?? <span className="font-sans text-muted">—</span>}
              </td>
              <td className={`${cell} text-[13.5px]`}>
                <Detail pairs={event.detail} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function ActivityScreen() {
  const page = Route.useLoaderData()
  const filter = Route.useSearch()
  const { after: _, ...narrowing } = filter
  return (
    <AccountPage
      eyebrow="Account"
      title="Activity"
      titleTestId="activity-title"
      lead={`What every account has done: sign-ins, changes to accounts and keys, imports and AI use, kept for a year. Times are in ${page.timeZone}.`}
      nav
    >
      <Filters filter={filter} problem={page.problem === 'ip'} />
      {page.problem === 'ip' && (
        <Notice kind="error" id={IP_PROBLEM_ID} data-testid="activity-ip-problem">
          That isn’t an IP address or a range such as 203.0.113.0/24.
        </Notice>
      )}
      {page.problem === null && page.events.length === 0 && (
        <p data-testid="activity-empty" className="mt-6 text-[15px] text-muted">
          {isFiltering(filter) ? 'No events match these filters.' : 'No events yet.'}
        </p>
      )}
      {page.events.length > 0 && (
        <>
          <p className="mt-6 text-[15px]">
            <a
              href={csvHref(page.filter)}
              className="font-medium text-accent underline-offset-4 hover:underline"
              data-testid="activity-csv"
            >
              Download as CSV
            </a>{' '}
            <span className="text-muted">(the newest {ACTIVITY_EXPORT_MAX.toLocaleString('en-GB')} at most)</span>
          </p>
          <EventsTable events={page.events} timeZone={page.timeZone} />
        </>
      )}
      {page.next && (
        <p className="mt-6">
          <Link
            to={ACTION}
            search={{ ...narrowing, after: page.next }}
            className="text-[15px] font-medium text-accent underline-offset-4 hover:underline"
          >
            Older events
          </Link>
        </p>
      )}
    </AccountPage>
  )
}
