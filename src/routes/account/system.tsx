import { createFileRoute, redirect } from '@tanstack/react-router'
import { AccountPage, DateTime } from '~/client/features/account/ui'
import { cn } from '~/client/lib/cn'
import { getSystemPage } from '~/server/account-functions'
import { SITE_NAME } from '~/shared/lib/site'
import { LATE_AFTER_INTERVALS, type TaskHealth, type TaskStatusView } from '~/shared/system/tasks'

export const Route = createFileRoute('/account/system')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/system' } })
  },
  loader: () => getSystemPage(),
  head: () => ({ meta: [{ title: `System | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  component: SystemScreen,
})

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** A span of time in words, in hours when it is whole hours, else in minutes: “3 hours”, “6 minutes”. */
function spanText(ms: number): string {
  const [count, unit] = ms % HOUR === 0 ? [ms / HOUR, 'hour'] : [Math.round(ms / MINUTE), 'minute']
  return count === 1 ? `${unit}` : `${count} ${unit}s`
}

const HEALTH_TONE: Record<TaskHealth, string> = {
  ok: 'bg-hue-lime/15 text-hue-lime-ink',
  late: 'bg-red-600/10 text-red-700 dark:text-red-300',
  failing: 'bg-red-600/10 text-red-700 dark:text-red-300',
  waiting: 'bg-panel text-muted',
}

function healthText(task: TaskStatusView): string {
  if (task.health === 'ok') return 'Running'
  if (task.health === 'waiting') return 'Not run yet'
  if (task.health === 'failing') return 'Failing, no success yet'
  return `No success in ${spanText(LATE_AFTER_INTERVALS * task.everyMs)}`
}

const countText = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function When({ iso }: { iso: string | null }) {
  return iso ? <DateTime iso={iso} /> : <>Never</>
}

function TaskSection({ task }: { task: TaskStatusView }) {
  const titleId = `task-${task.name}-title`
  return (
    <section
      aria-labelledby={titleId}
      data-testid="system-task"
      data-key={task.name}
      className="mt-6 rounded-[22px] border border-line bg-surface p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={titleId} className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink">
          {task.title}
        </h2>
        <span
          data-testid="system-task-health"
          className={cn(
            'inline-flex rounded-full px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap',
            HEALTH_TONE[task.health],
          )}
        >
          {healthText(task)}
        </span>
      </div>
      <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-muted">
        {task.about} Runs every {spanText(task.everyMs)}.
      </p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-[15px]">
        <dt className="text-muted">Last success</dt>
        <dd className="text-ink">
          <When iso={task.lastSucceededAt} />
        </dd>
        <dt className="text-muted">Last failure</dt>
        <dd className="text-ink">
          <When iso={task.lastFailedAt} />
        </dd>
        <dt className="text-muted">Runs</dt>
        <dd className="text-ink">
          {countText(task.runs, 'run', 'runs')}, {task.failures} failed
        </dd>
      </dl>
      {task.lastError && (
        <>
          <p className="mt-4 text-[14px] font-medium text-ink">Last error</p>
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

function SystemScreen() {
  const { tasks } = Route.useLoaderData()
  return (
    <AccountPage
      eyebrow="Account"
      title="System"
      titleTestId="system-title"
      lead="What Folio does on its own, and whether it’s working. A task is late when it hasn’t succeeded in three of its intervals."
      nav
    >
      {tasks.map((task) => (
        <TaskSection key={task.name} task={task} />
      ))}
    </AccountPage>
  )
}
