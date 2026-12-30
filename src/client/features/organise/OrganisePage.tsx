import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { useSubmitOnce } from '~/client/features/account/submit-once'
import { AccountPage, Button, DateTime, mutedText, Notice, Section } from '~/client/features/account/ui'
import { cn } from '~/client/lib/cn'
import { useMounted } from '~/client/lib/use-mounted'
import { getOrganisePage, getOrganiseProgress } from '~/server/account-functions'
import { formatCount, formatNumber } from '~/shared/i18n/intl-format'
import { aiModelName, isAiModel, providerName } from '~/shared/lib/ai-models'
import type {
  OrganisePageView,
  OrganiseRunView,
  OrganiseScopeView,
  PressPlan,
  SuggestionGroup,
} from '~/shared/organise/contract'
import {
  FULL_MESSAGE,
  isDone,
  noticeText,
  type OrganiseNotice,
  PROBLEM_MESSAGES,
  SCOPE_TITLES,
  SENT_MESSAGES,
  unsortedText,
} from './organise-text'

const PAGE = '/account/organise'

/** How often a page left open asks how far the run got. */
export const ASK_EVERY_MS = 5_000

const link = 'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'
const strong = 'text-[16px] font-medium text-ink'

/** The page as it was last asked for, and the suggestions the reader is looking at. */
interface Live {
  /** What the page was opened with, which a new one replaces altogether. */
  opened: OrganisePageView
  page: OrganisePageView
  groups: readonly SuggestionGroup[]
  /** How many items had suggestions when `groups` were taken. */
  shown: number
}

const allOf = (opened: OrganisePageView, page: OrganisePageView): Live => ({
  opened,
  page,
  groups: page.groups,
  shown: page.proposed,
})

/**
 * The page while a run goes on. In view, it asks every few seconds how far the run got, and for the whole page once it
 * is over. New suggestions wait for `showNew`, unless there were none to look at yet: every one comes ticked, so one
 * that slipped into a group just before its button was pressed would be filed unseen. An answer that doesn't come, as
 * on a train, leaves the page as it was, where the router's own reload would show its error page.
 */
function useLive(opened: OrganisePageView) {
  const [state, setState] = useState(() => allOf(opened, opened))
  const live = state.opened === opened ? state : allOf(opened, opened)
  const { page, groups, shown } = live
  const running = page.run.state === 'running'
  const empty = groups.length === 0
  const book = opened.book?.id
  useEffect(() => {
    if (!running) return
    let left = false
    let asking = false
    const ask = async () => {
      const progress = await getOrganiseProgress()
      const whole = progress.run.state !== 'running' || (empty && progress.proposed > shown)
      const next = whole ? await getOrganisePage({ data: { book } }) : null
      if (left) return
      setState((before) => {
        const now = before.opened === opened ? before : allOf(opened, opened)
        if (!next) return { ...now, page: { ...now.page, ...progress } }
        return now.groups.length === 0 ? allOf(opened, next) : { ...now, page: next }
      })
    }
    const timer = setInterval(() => {
      if (asking || document.visibilityState !== 'visible') return
      asking = true
      ask()
        .catch(() => {})
        .finally(() => {
          asking = false
        })
    }, ASK_EVERY_MS)
    return () => {
      left = true
      clearInterval(timer)
    }
  }, [running, empty, shown, opened, book])
  const showNew = async () => {
    const next = await getOrganisePage({ data: { book } }).catch(() => null)
    if (next) setState(allOf(opened, next))
    return next !== null
  }
  return { page, groups, hasNew: page.proposed > shown, showNew }
}

const keyOf = (group: SuggestionGroup) => `${group.kind} ${group.name}`

/** A plain form that posts one intent, and lands back on the page it is on. */
function IntentForm({
  intent,
  page,
  children,
}: {
  intent: 'start' | 'continue' | 'stop' | 'clear'
  page: OrganisePageView
  children: ReactNode
}) {
  const submitOnce = useSubmitOnce()
  return (
    <form method="post" action={PAGE} onSubmit={submitOnce} className="shrink-0">
      <input type="hidden" name="intent" value={intent} />
      {/** The model this page names, so that nothing goes to another one chosen since. */}
      {(intent === 'start' || intent === 'continue') && (
        <input type="hidden" name="answers" value={page.answers?.key ?? ''} />
      )}
      {page.book && <input type="hidden" name="book" value={page.book.id} />}
      {children}
    </form>
  )
}

/** Who is sent what the cards list, and who pays; or how to choose someone. */
function WhoAnswers({ answers }: Pick<OrganisePageView, 'answers'>) {
  if (!answers)
    return (
      <p className={mutedText} data-testid="organise-no-model">
        <Trans>
          Your own AI model does this. First, add an API key for the model you chose for Ask, or your own endpoint, on{' '}
          <AppLink href="/account/api-keys" className={link} data-testid="organise-keys">
            API keys
          </AppLink>
          .
        </Trans>
      </p>
    )
  const { provider, model } = answers
  const name = isAiModel(model) ? aiModelName(model) : model
  const maker = providerName(provider)
  return (
    <p className={mutedText} data-testid="organise-answers">
      {provider === 'compatible' ? (
        <Trans>It goes to your own endpoint, for your Ask model, {name}.</Trans>
      ) : (
        <Trans>
          It goes to {maker}, for your Ask model, {name}, on your own API key, and they bill you for it.
        </Trans>
      )}
    </p>
  )
}

function Estimate({ plan }: { plan: PressPlan }) {
  const { i18n } = useLingui()
  const requests = formatCount(i18n.locale, plan.requests)
  const tokens = formatNumber(i18n.locale, plan.tokens)
  return (
    <p className={mutedText} data-testid="organise-estimate">
      <Plural
        value={plan.requests}
        one={`At most about ${requests} request and ${tokens} tokens sent, with the answers on top.`}
        other={`At most about ${requests} requests and ${tokens} tokens sent, with the answers on top.`}
      />
    </p>
  )
}

/** What a press takes when that isn't everything. */
function Newest({ count, plan }: { count: number; plan: PressPlan }) {
  const { i18n } = useLingui()
  const items = formatCount(i18n.locale, plan.items)
  if (plan.items === 0 || plan.items === count) return null
  return (
    <p className={mutedText} data-testid="organise-newest">
      <Plural
        value={plan.items}
        one={`Start takes the newest one. Press it again later for more.`}
        other={`Start takes the newest ${items}. Press it again later for more.`}
      />
    </p>
  )
}

const card = 'flex flex-col gap-4 py-6 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-8'

function ScopeCard({ view, page }: { view: OrganiseScopeView; page: OrganisePageView }) {
  const { t, i18n } = useLingui()
  const { scope, count, plan } = view
  const title = t(SCOPE_TITLES[scope])
  return (
    <li className={card} data-testid="organise-scope" data-key={scope}>
      <div className="space-y-2">
        <h3 className="font-display text-[18px] font-semibold text-ink">{title}</h3>
        <p className={strong} data-testid="organise-count">
          {t(unsortedText(scope, count, i18n.locale))}
        </p>
        {plan && plan.items > 0 && <Estimate plan={plan} />}
        {plan && <Newest count={count} plan={plan} />}
        <p className={mutedText}>{t(SENT_MESSAGES[scope])}</p>
        <WhoAnswers answers={page.answers} />
      </div>
      <IntentForm intent="start" page={page}>
        <input type="hidden" name="scope" value={scope} />
        <Button disabled={!plan || plan.items === 0 || page.run.state !== 'idle'} data-testid="organise-start">
          <Trans>
            Start<span className="sr-only"> with {title}</span>
          </Trans>
        </Button>
      </IntentForm>
    </li>
  )
}

/** The one book the page was opened for, from that book's own page. */
function NamedBook({ page, book }: { page: OrganisePageView; book: NonNullable<OrganisePageView['book']> }) {
  const { t } = useLingui()
  const { plan } = book
  const title = (
    <AppLink href={book.href} className={link} data-testid="organise-book-link">
      <span dir="auto">{book.title}</span>
    </AppLink>
  )
  return (
    <Section id="book" title={t`Shelves for this book`} data-testid="organise-book">
      <div className={card}>
        <div className="space-y-2">
          <p className={strong}>{title}</p>
          {book.settled && (
            <p className={strong} data-testid="organise-book-settled">
              <Trans>No shelf to suggest for this book.</Trans>
            </p>
          )}
          {plan && plan.items > 0 && <Estimate plan={plan} />}
          <p className={mutedText}>
            <Trans>
              Your model gets its title, its author or site, its language, and its description, chapter titles and first
              lines, or an article’s summary, with the names of your shelves.
            </Trans>
          </p>
          <WhoAnswers answers={page.answers} />
        </div>
        <IntentForm intent="start" page={page}>
          <Button disabled={!plan || plan.items === 0 || page.run.state !== 'idle'} data-testid="organise-start-book">
            <Trans>Suggest shelves</Trans>
          </Button>
        </IntentForm>
      </div>
    </Section>
  )
}

/** Why a run waits, when there is a reason beyond what the model couldn't sort. */
function WhyPaused({ run }: { run: Exclude<OrganiseRunView, { state: 'idle' }> }) {
  const { t } = useLingui()
  if (run.state === 'interrupted')
    return <Trans>Folio restarted while your model was answering. Continue goes on from where it stopped.</Trans>
  if (run.problem === 'limited')
    return run.retryAt ? (
      <Trans>
        You’ve made 60 requests in the last hour. Continue after <DateTime iso={run.retryAt} timeOnly />.
      </Trans>
    ) : (
      <Trans>You’ve made 60 requests in the last hour. Continue later.</Trans>
    )
  return run.problem ? t(PROBLEM_MESSAGES[run.problem]) : null
}

function runTitle(state: OrganiseRunView['state']): MessageDescriptor {
  if (state === 'running') return msg`Your model is answering`
  if (state === 'interrupted' || state === 'paused') return msg`Waiting for you`
  return msg`Your last run`
}

/** How far the run got. It stays, saying so, when one that was going on ends, as its text is read out as it changes. */
function Run({ page, hydrated }: { page: OrganisePageView; hydrated: boolean }) {
  const { t, i18n } = useLingui()
  const { run } = page
  const book = page.book?.id
  const [seenRunning] = useState(run.state === 'running')
  if (run.state === 'idle' && !seenRunning) return null
  const count = (value: number) => formatCount(i18n.locale, value)
  const progress = () => {
    if (run.state === 'idle') return t`Finished. Nothing more is sent.`
    const done = count(run.done)
    const total = count(run.total)
    return t`Looked at ${done} of ${total}`
  }
  const failed = run.state === 'idle' ? 0 : run.failed
  const failedShown = count(failed)
  const paused = run.state === 'interrupted' || run.state === 'paused'
  return (
    <Section id="run" title={t(runTitle(run.state))} data-testid="organise-run">
      <p role="status" className={strong} data-testid="organise-progress">
        {progress()}
      </p>
      {(run.state === 'interrupted' || (run.state === 'paused' && run.problem)) && (
        <p className={`${mutedText} mt-2`} data-testid="organise-why">
          <WhyPaused run={run} />
        </p>
      )}
      {failed > 0 && (
        <p className={`${mutedText} mt-2`} data-testid="organise-failed">
          <Plural
            value={failed}
            one={`Your model’s answer about ${failedShown} of them couldn’t be read. Continue tries it again.`}
            other={`Your model’s answers about ${failedShown} of them couldn’t be read. Continue tries them again.`}
          />
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3 empty:hidden">
        {paused && (
          <IntentForm intent="continue" page={page}>
            <Button data-testid="organise-continue">
              <Trans>Continue</Trans>
            </Button>
          </IntentForm>
        )}
        {run.state !== 'idle' && (
          <IntentForm intent="stop" page={page}>
            <Button variant="secondary" data-testid="organise-stop">
              <Trans>Stop</Trans>
            </Button>
          </IntentForm>
        )}
        {run.state === 'running' && !hydrated && (
          <a
            href={book ? `${PAGE}?book=${book}` : PAGE}
            className={`${link} inline-flex min-h-11 items-center text-[15px]`}
            data-testid="organise-reload"
          >
            <Trans>Reload</Trans>
          </a>
        )}
      </div>
    </Section>
  )
}

/** Everything suggested for one shelf or tag, all ticked, with what to do with the ones left ticked. */
function Group({ group, book }: { group: SuggestionGroup; book: string | undefined }) {
  const id = useId()
  const submitOnce = useSubmitOnce()
  const { kind, name, isNew, items } = group
  return (
    <li className="py-6 first:pt-0 last:pb-0" data-testid="organise-group" data-key={keyOf(group)}>
      <form method="post" action={PAGE} onSubmit={submitOnce} aria-labelledby={id}>
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="name" value={name} />
        {book && <input type="hidden" name="book" value={book} />}
        <h3 id={id} className="flex flex-wrap items-center gap-2 font-display text-[18px] font-semibold text-ink">
          <span dir="auto" className="min-w-0 break-words">
            {name}
          </span>
          {isNew && (
            <span
              className="rounded-full border border-line bg-inset px-2.5 py-0.5 font-sans text-[12.5px] font-medium text-muted"
              data-testid="organise-new"
            >
              <Trans>New</Trans>
            </span>
          )}
        </h3>
        <ul className="mt-2">
          {items.map((item) => (
            <li key={item.id}>
              <label className="flex min-h-11 items-start gap-3 py-2 text-[15px]">
                <input
                  type="checkbox"
                  name="item"
                  value={item.id}
                  defaultChecked
                  data-testid="organise-item"
                  data-key={item.id}
                  className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]"
                />
                <span className="min-w-0 break-words">
                  <span dir="auto" className="block text-ink">
                    {item.text}
                  </span>
                  {item.by && (
                    <span dir="auto" className="block text-[14px] text-muted">
                      {item.by}
                    </span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-3">
          <Button name="intent" value="apply" className="h-auto min-h-12 py-2" data-testid="organise-apply">
            <span className="min-w-0 break-words">
              {kind === 'book' ? <Trans>Add to {name}</Trans> : <Trans>Add the tag {name}</Trans>}
            </span>
          </Button>
          <Button name="intent" value="dismiss" variant="secondary" data-testid="organise-dismiss">
            <Trans>
              Dismiss<span className="sr-only"> for {name}</span>
            </Trans>
          </Button>
        </div>
      </form>
    </li>
  )
}

/** Every suggestion the reader is looking at, by shelf and then by tag, and the way to the ones that came since. */
function Suggestions({
  groups,
  hasNew,
  showNew,
  book,
}: {
  groups: readonly SuggestionGroup[]
  hasNew: boolean
  showNew: () => Promise<boolean>
  book: string | undefined
}) {
  const { t } = useLingui()
  const top = useRef<HTMLDivElement>(null)
  const sections = [
    { id: 'shelves', title: t`Suggested shelves`, groups: groups.filter((group) => group.kind === 'book') },
    { id: 'tags', title: t`Suggested tags`, groups: groups.filter((group) => group.kind === 'highlight') },
  ]
  const show = async () => {
    /** The button goes away with what it showed, so the focus goes to the suggestions. */
    if (await showNew()) top.current?.focus()
  }
  return (
    <div ref={top} tabIndex={-1} className="outline-none" data-testid="organise-suggestions">
      <div className={cn('flex flex-wrap items-center gap-3', hasNew && 'mt-8')}>
        <p role="status" className={strong} data-testid="organise-more">
          {hasNew && <Trans>New suggestions have come in.</Trans>}
        </p>
        {hasNew && (
          <Button type="button" variant="secondary" onClick={() => void show()} data-testid="organise-show">
            <Trans>Show them</Trans>
          </Button>
        )}
      </div>
      {sections.map(
        (section) =>
          section.groups.length > 0 && (
            <Section key={section.id} id={section.id} title={section.title}>
              <ul className="divide-y divide-line">
                {section.groups.map((group) => (
                  <Group key={keyOf(group)} group={group} book={book} />
                ))}
              </ul>
            </Section>
          ),
      )}
    </div>
  )
}

/** What was asked about with nothing left to suggest, and the button that forgets it and every suggestion. */
function Kept({ page }: { page: OrganisePageView }) {
  const { t, i18n } = useLingui()
  if (!page.clearable) return null
  const settled = formatCount(i18n.locale, page.settled)
  return (
    <Section id="kept" title={t`Already looked at`}>
      <div className={card}>
        <div className="space-y-2">
          {page.settled > 0 && (
            <p className={mutedText} data-testid="organise-settled">
              <Plural
                value={page.settled}
                one={`${settled} looked at, with nothing left to suggest. It isn’t sent again for 30 days, unless you press Clear.`}
                other={`${settled} looked at, with nothing left to suggest. They aren’t sent again for 30 days, unless you press Clear.`}
              />
            </p>
          )}
          <p className={mutedText}>
            <Trans>
              Clear forgets this and every suggestion you haven’t answered, so a later Start may ask about them again.
              Nothing on your shelves or your highlights changes.
            </Trans>
          </p>
        </div>
        <IntentForm intent="clear" page={page}>
          <Button variant="secondary" data-testid="organise-clear">
            <Trans>Clear</Trans>
          </Button>
        </IntentForm>
      </div>
    </Section>
  )
}

/**
 * The Organise page: what isn't sorted, a run of the reader's own model over it, and what it suggests, by shelf and by
 * tag, for the reader to accept. Plain forms, so it works without JavaScript.
 */
export function OrganisePage({
  page: opened,
  notice,
  count,
}: {
  page: OrganisePageView
  notice: OrganiseNotice | undefined
  count: number
}) {
  const { t, i18n } = useLingui()
  const hydrated = useMounted()
  const { page, groups, hasNew, showNew } = useLive(opened)
  const running = page.run.state === 'running'
  /** That a run began is news only while it goes on. */
  const over = (notice === 'started' || notice === 'continued') && !running
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Organise`}
      titleTestId="organise-title"
      lead={t`Have your own AI model suggest shelves for the books and articles that are on none, and tags for your highlights. Nothing is sent until you press Start, and nothing is put on a shelf or tagged until you accept it.`}
      nav
    >
      {notice && !over && (
        <Notice kind={isDone(notice) ? 'success' : 'error'} data-testid="organise-notice">
          {t(noticeText(notice, count, i18n.locale))}
        </Notice>
      )}
      <Run page={page} hydrated={hydrated} />
      {page.full && (
        <Notice kind="warning" data-testid="organise-full">
          {t(FULL_MESSAGE)}
        </Notice>
      )}
      {page.book && <NamedBook page={page} book={page.book} />}
      <Suggestions groups={groups} hasNew={hasNew} showNew={showNew} book={page.book?.id} />
      <Section id="unsorted" title={t`Not sorted yet`}>
        <ul className="divide-y divide-line">
          {page.scopes.map((view) => (
            <ScopeCard key={view.scope} view={view} page={page} />
          ))}
        </ul>
      </Section>
      <Kept page={page} />
    </AccountPage>
  )
}
