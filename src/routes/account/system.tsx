import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { AccountPage, DateTime } from '~/client/features/account/ui'
import { everyText, healthText, runsText, TASK_TEXT } from '~/client/features/admin/task-text'
import { cn } from '~/client/lib/cn'
import { getSystemPage } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'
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
        <h2 id={titleId} className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink">
          {t(text.title)}
        </h2>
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

function SystemScreen() {
  const { tasks } = Route.useLoaderData()
  const { t } = useLingui()
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`System`}
      titleTestId="system-title"
      lead={t`What Folio does on its own, and whether it’s working. A task is late when it hasn’t succeeded in three of its intervals.`}
      nav
    >
      {tasks.map((task) => (
        <TaskSection key={task.name} task={task} />
      ))}
    </AccountPage>
  )
}
