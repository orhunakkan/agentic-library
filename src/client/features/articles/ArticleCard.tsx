import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { AppLink } from '~/client/components/AppLink'
import { ReportAnswer } from '~/client/features/ai-reports/ReportAnswer'
import { AddToQueue } from '~/client/features/listen-queue/AddToQueue'
import { cn } from '~/client/lib/cn'
import type { ArticlesView, ArticleView, FiledShelf } from '~/shared/articles/contract'
import { privateBookHref, privateBookSlug } from '~/shared/content/book-slug'
import { formatDate } from '~/shared/i18n/intl-format'
import { shelfFilter } from '~/shared/shelves/shelves'
import { agoText, cardLine, READ_STATE_TEXT, SUMMARY_STATE_TEXT } from './article-messages'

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

const actionShape =
  'inline-flex min-h-10 max-w-full items-center justify-center rounded-xl px-4 text-[14px] font-semibold transition'
const actionColours = 'border border-line bg-surface text-ink hover:border-accent-line hover:bg-panel'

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
  shelf,
  'data-testid': testId,
}: {
  intent: string
  label: string
  article: ArticleView
  view: ArticlesView
  danger?: boolean
  /** The name of the suggested shelf a button adds the article to, or the id of the one it takes it off. */
  shelf?: string
  'data-testid': string
}) {
  return (
    <form method="post" action="/account/articles">
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={article.id} />
      <input type="hidden" name="view" value={view} />
      {shelf !== undefined && <input type="hidden" name="shelf" value={shelf} />}
      <button
        type="submit"
        className={cn(
          actionShape,
          danger
            ? 'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40'
            : actionColours,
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

/**
 * A shelf the model put the article on, as a link to it in the library; by name alone for an archived article, which
 * the library leaves out. The model files on the server, so a library this tab has open already is loaded again.
 */
function FiledShelfName({ id, name, archived }: FiledShelf & { archived: boolean }) {
  const router = useRouter()
  const nameClass = 'min-w-0 text-[14px] font-semibold break-words text-ink'
  if (archived) return <span className={nameClass}>{name}</span>
  return (
    <AppLink
      href={`/library?filter=${shelfFilter(id)}`}
      preload={false}
      onClick={() => void router.invalidate({ filter: (match) => match.routeId === '/library/' })}
      className={cn(nameClass, 'underline decoration-line underline-offset-4 transition hover:decoration-accent')}
      data-testid="article-filed-shelf"
      data-key={id}
    >
      {name}
    </AppLink>
  )
}

interface CardProps {
  article: ArticleView
  view: ArticlesView
  /** Whether the reader has new articles summarised, so one without a summary offers it too. */
  summarising: boolean
}

function FiledShelves({ article, view }: { article: ArticleView; view: ArticlesView }) {
  const { t } = useLingui()
  if (article.filedShelves.length === 0) return null
  return (
    <fieldset className="mt-3" data-testid="article-filed-shelves">
      <legend className="text-[13.5px] font-medium text-muted">{t`Your model put this on`}</legend>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
        {article.filedShelves.map(({ id, name }) => (
          <div key={id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <FiledShelfName id={id} name={name} archived={article.archivedAt !== null} />
            <CardAction
              intent="unshelve"
              label={t`Take off ${name}`}
              shelf={id}
              article={article}
              view={view}
              data-testid="article-unshelve"
            />
          </div>
        ))}
      </div>
    </fieldset>
  )
}

function SuggestedShelves({ article, view }: { article: ArticleView; view: ArticlesView }) {
  const { t } = useLingui()
  if (article.suggestedShelves.length === 0) return null
  return (
    <fieldset className="mt-3">
      <legend className="text-[13.5px] font-medium text-muted">{t`Suggested shelves`}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {article.suggestedShelves.map(({ name, isNew }) => (
          <CardAction
            key={name}
            intent="shelve"
            label={isNew ? t`New shelf: ${name}` : t`Add to ${name}`}
            shelf={name}
            article={article}
            view={view}
            data-testid="article-suggested-shelf"
          />
        ))}
        <CardAction
          intent="dismiss-shelves"
          label={t`Dismiss`}
          article={article}
          view={view}
          data-testid="article-dismiss-shelves"
        />
      </div>
    </fieldset>
  )
}

/**
 * What the reader's AI model wrote of the article: its summary, closed until opened, or why there is none, with a
 * button to ask for one; the shelves it put the article on, each with a button to take it off; and the shelves it
 * suggested, each a button. `summarising` is the reader's setting.
 */
function ArticleSummary({ article, view, summarising }: CardProps) {
  const { t } = useLingui()
  const { summary, summaryState } = article
  const askable = summary === null && summaryState !== 'pending' && (summaryState !== null || summarising)
  return (
    <>
      {summary !== null && (
        <details className="mt-3" data-testid="article-summary" data-key={article.id}>
          <summary className="w-fit cursor-pointer text-[14px] font-semibold text-ink">
            {t`Summary`}
            <span className="sr-only"> {article.title}</span>
          </summary>
          <p
            lang={article.language}
            dir="auto"
            className="mt-2 max-w-[68ch] text-[15px] leading-relaxed break-words whitespace-pre-line text-body"
          >
            {summary}
          </p>
          <div className="mt-1 -ml-2">
            <ReportAnswer surface="summary" text={summary} about={article.title} site />
          </div>
        </details>
      )}
      {summary === null && summaryState !== null && (
        <p className="mt-3 text-[14px] text-muted" data-testid="article-summary-state" data-key={summaryState}>
          {t(SUMMARY_STATE_TEXT[summaryState])}
        </p>
      )}
      {askable && (
        <div className="mt-3">
          <CardAction
            intent="summarise"
            label={t`Summarise`}
            article={article}
            view={view}
            data-testid="article-summarise"
          />
        </div>
      )}
      <FiledShelves article={article} view={view} />
      <SuggestedShelves article={article} view={view} />
    </>
  )
}

function ArticleActions({ article, view }: { article: ArticleView; view: ArticlesView }) {
  const { t } = useLingui()
  const archived = article.archivedAt !== null
  return (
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
      <AppLink
        href={`${privateBookHref(article.id)}#send`}
        className={cn(actionShape, actionColours)}
        data-testid="article-send"
        data-key={article.id}
      >
        {t`Send to e-reader`}
        <span className="sr-only"> {article.title}</span>
      </AppLink>
      <CardAction intent="delete" label={t`Delete`} article={article} view={view} danger data-testid="article-delete" />
    </div>
  )
}

export function ArticleCard({ article, view, summarising }: CardProps) {
  const { t } = useLingui()
  const line = t(cardLine(article.site, article.words))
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
        <ArticleSummary article={article} view={view} summarising={summarising} />
      </div>
      <ArticleActions article={article} view={view} />
    </li>
  )
}
