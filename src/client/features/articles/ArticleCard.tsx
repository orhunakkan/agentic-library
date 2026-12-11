import { Trans, useLingui } from '@lingui/react/macro'
import { AppLink } from '~/client/components/AppLink'
import { AddToQueue } from '~/client/features/listen-queue/AddToQueue'
import { cn } from '~/client/lib/cn'
import type { ArticlesView, ArticleView } from '~/shared/articles/contract'
import { privateBookSlug } from '~/shared/content/book-slug'
import { formatDate } from '~/shared/i18n/intl-format'
import { agoText, cardLine, READ_STATE_TEXT } from './article-messages'

function Ago({ iso }: { iso: string }) {
  const { t, i18n } = useLingui()
  return (
    <time
      dateTime={iso}
      title={formatDate(i18n.locale, iso, { dateStyle: 'short', timeStyle: 'medium' })}
      suppressHydrationWarning
    >
      {t(agoText(i18n.locale, iso))}
    </time>
  )
}

function ReadState({ article }: { article: ArticleView }) {
  const { t } = useLingui()
  return (
    <p
      className={cn(
        'mt-1.5 inline-flex items-center gap-1.5 text-[13.5px] font-medium',
        article.read === 'unread' ? 'text-ink' : 'text-muted',
      )}
      data-testid="article-read-state"
      data-key={article.read}
    >
      {article.read === 'unread' && (
        <span className="size-2 rounded-full bg-accent" aria-hidden data-testid="article-unread-dot" />
      )}
      {t(READ_STATE_TEXT[article.read])}
    </p>
  )
}

/**
 * One of the card's buttons: a plain form post to the Articles page, so it works without JavaScript. It carries the
 * tab it was on, so the reader lands back there, and says the article's title to a screen reader.
 */
function CardAction({
  intent,
  label,
  article,
  view,
  danger = false,
  'data-testid': testId,
}: {
  intent: string
  label: string
  article: ArticleView
  view: ArticlesView
  danger?: boolean
  'data-testid': string
}) {
  return (
    <form method="post" action="/account/articles">
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={article.id} />
      <input type="hidden" name="view" value={view} />
      <button
        type="submit"
        className={cn(
          'inline-flex h-10 items-center justify-center rounded-xl px-4 text-[14px] font-semibold transition',
          danger
            ? 'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40'
            : 'border border-line bg-surface text-ink hover:border-accent-line hover:bg-panel',
        )}
        data-testid={testId}
        data-key={article.id}
      >
        {label}
        <span className="sr-only"> {article.title}</span>
      </button>
    </form>
  )
}

export function ArticleCard({ article, view }: { article: ArticleView; view: ArticlesView }) {
  const { t } = useLingui()
  const line = t(cardLine(article.site, article.words))
  const archived = article.archivedAt !== null
  return (
    <li
      className="flex flex-wrap items-start gap-3 rounded-[22px] border border-line bg-surface p-5 md:p-6"
      data-testid="article-card"
      data-key={article.id}
    >
      <div className="min-w-0 flex-[1_1_360px]">
        <h2 className="font-display text-[19px] leading-snug font-bold tracking-[-0.01em] break-words text-ink">
          <AppLink
            href={article.readHref}
            preload={false}
            className="underline-offset-4 hover:text-accent hover:underline"
            data-testid="article-read"
            data-key={article.id}
          >
            {article.title}
          </AppLink>
        </h2>
        <p className="mt-2 text-[14px] text-muted">
          <Trans>
            {line} · saved <Ago iso={article.savedAt} />
          </Trans>
        </p>
        <ReadState article={article} />
      </div>
      <div className="flex flex-wrap gap-2">
        <AddToQueue book={privateBookSlug(article.id)} compact name={article.title} />
        {archived ? (
          <CardAction
            intent="unarchive"
            label={t`Move to inbox`}
            article={article}
            view={view}
            data-testid="article-unarchive"
          />
        ) : (
          <CardAction intent="archive" label={t`Archive`} article={article} view={view} data-testid="article-archive" />
        )}
        {article.read === 'read' ? (
          <CardAction
            intent="unread"
            label={t`Mark as unread`}
            article={article}
            view={view}
            data-testid="article-mark-unread"
          />
        ) : (
          <CardAction
            intent="read"
            label={t`Mark as read`}
            article={article}
            view={view}
            data-testid="article-mark-read"
          />
        )}
        <CardAction
          intent="delete"
          label={t`Delete`}
          article={article}
          view={view}
          danger
          data-testid="article-delete"
        />
      </div>
    </li>
  )
}
