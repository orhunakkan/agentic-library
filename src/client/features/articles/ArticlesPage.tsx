import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Notice } from '~/client/features/account/ui'
import { MailAddressSection } from '~/client/features/mail-in/MailAddressSection'
import { MailWaitingList } from '~/client/features/mail-in/MailWaitingList'
import { cn } from '~/client/lib/cn'
import { useMounted } from '~/client/lib/use-mounted'
import type { ArticlesState, ArticlesView, ArticleView } from '~/shared/articles/contract'
import { ArticleCard } from './ArticleCard'
import {
  type ArticlesDone,
  articleProblemText,
  countText,
  DELETE_NOTE,
  DONE_TEXT,
  EMPTY_ARCHIVE,
  EMPTY_INBOX,
  INTRO,
  NEEDS_JAVASCRIPT,
  viewLabel,
} from './article-messages'
import { SaveArticleForm } from './SaveArticleForm'

export type ArticlesError = 'missing' | 'invalid' | 'unavailable'
export type ArticlesNotice = ArticlesDone | ArticlesError

const isDone = (notice: ArticlesNotice): notice is ArticlesDone => Object.hasOwn(DONE_TEXT, notice)

const NOTICE_TEXT: Record<ArticlesError, MessageDescriptor> = {
  missing: msg`That article wasn’t found. It may have been deleted already.`,
  invalid: msg`That request wasn’t understood. Try again.`,
  unavailable: msg`Something went wrong. Try again in a few minutes.`,
}

const VIEW_HREFS: Record<ArticlesView, string> = {
  inbox: '/account/articles',
  archive: '/account/articles?view=archive',
}

/** The inbox newest saved first, as the server lists them, and the archive newest archived first. */
function split(articles: readonly ArticleView[]): Record<ArticlesView, ArticleView[]> {
  const archive = articles.filter((article) => article.archivedAt !== null)
  archive.sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''))
  return { inbox: articles.filter((article) => article.archivedAt === null), archive }
}

function ViewTabs({ open, counts }: { open: ArticlesView; counts: Record<ArticlesView, number> }) {
  const { t } = useLingui()
  return (
    <nav aria-label={t`Saved articles`} className="mt-8 flex w-fit gap-1 rounded-xl bg-inset p-1">
      {(['inbox', 'archive'] as const).map((view) => (
        <AppLink
          key={view}
          href={VIEW_HREFS[view]}
          preload={false}
          aria-current={view === open ? 'page' : undefined}
          data-testid="articles-view"
          data-key={view}
          className={cn(
            'inline-flex h-9 items-center rounded-lg px-3 text-[14px] font-semibold transition',
            view === open ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink',
          )}
        >
          {t(viewLabel(view, counts[view]))}
        </AppLink>
      ))}
    </nav>
  )
}

export function ArticlesPage({
  state,
  view = 'inbox',
  initialUrl,
  shareId,
  notice,
}: {
  state: ArticlesState
  view?: ArticlesView
  initialUrl?: string
  shareId?: string
  notice?: ArticlesNotice
}) {
  const { t } = useLingui()
  const hydrated = useMounted()
  return (
    <AccountPage eyebrow={t`Account`} title={t`Articles`} titleTestId="articles-title" lead={t(INTRO)}>
      {notice && isDone(notice) && (
        <Notice kind="success" data-testid="articles-done">
          {t(DONE_TEXT[notice])}
        </Notice>
      )}
      {notice && !isDone(notice) && (
        <Notice kind="error" data-testid="articles-notice">
          {t(NOTICE_TEXT[notice])}
        </Notice>
      )}
      {state.state === 'ready' ? (
        <ReadyArticles state={state} view={view} hydrated={hydrated} initialUrl={initialUrl} shareId={shareId} />
      ) : (
        <Notice kind="error" data-testid="articles-error">
          {t(articleProblemText(state.state === 'signed_out' ? 'signed_out' : 'failed'))}
        </Notice>
      )}
    </AccountPage>
  )
}

function ReadyArticles({
  state,
  view,
  hydrated,
  initialUrl,
  shareId,
}: {
  state: Extract<ArticlesState, { state: 'ready' }>
  view: ArticlesView
  hydrated: boolean
  initialUrl?: string
  shareId?: string
}) {
  const { t, i18n } = useLingui()
  const tabs = split(state.articles)
  const shown = tabs[view]
  return (
    <>
      <ViewTabs open={view} counts={{ inbox: tabs.inbox.length, archive: tabs.archive.length }} />
      {view === 'inbox' && (
        <>
          {state.mail && <MailAddressSection address={state.mail.address} hydrated={hydrated} />}
          {hydrated && (
            <MailWaitingList items={state.mailWaiting} imageBytesUsed={state.imageBytesUsed} limits={state.limits} />
          )}
          {hydrated ? (
            <SaveArticleForm
              initialUrl={initialUrl}
              shareId={shareId}
              max={state.max}
              testHosts={state.testHosts}
              imageBytesUsed={state.imageBytesUsed}
              limits={state.limits}
              articles={state.articles}
            />
          ) : (
            <p className="mt-8 text-[14.5px] font-medium text-ink" data-testid="articles-needs-javascript">
              {t(NEEDS_JAVASCRIPT)}
            </p>
          )}
        </>
      )}
      <p className="mt-10 text-[14px] font-medium text-muted" data-testid="articles-count">
        {t(countText(state.articles.length, state.max, i18n.locale))}
      </p>
      {shown.length === 0 ? (
        <p className="mt-4 text-[15px] text-body" data-testid="articles-empty">
          {t(view === 'inbox' ? EMPTY_INBOX : EMPTY_ARCHIVE)}
        </p>
      ) : (
        <ul className="mt-4 flex flex-col gap-4">
          {shown.map((article) => (
            <ArticleCard key={article.id} article={article} view={view} />
          ))}
        </ul>
      )}
      <p className="mt-5 text-[13.5px] text-muted">{t(DELETE_NOTE)}</p>
    </>
  )
}
