import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { LocalDate } from '~/client/features/account/ui'
import { articleFailureText, progressText, type SaveStage } from '~/client/features/articles/article-messages'
import type { SaveOutcome } from '~/client/features/articles/article-save'
import { loadSaver } from '~/client/features/articles/article-saver'
import type { ArticleFailure } from '~/client/features/articles/articles-client'
import { cn } from '~/client/lib/cn'
import { privateBookHref } from '~/shared/content/private-book'
import type { FeedItemView } from '~/shared/feeds/contract'
import type { InstanceLimits } from '~/shared/limits/limits'
import { setFeedItem } from './feed-client'

type State =
  | { kind: 'idle' }
  | { kind: 'saving'; progress: SaveStage }
  | { kind: 'saved'; articleId: string }
  | { kind: 'error'; failure: ArticleFailure }

const link = 'font-semibold underline underline-offset-2'
const action =
  'inline-flex h-10 items-center justify-center rounded-xl px-4 text-[14px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50'

/** The saved article's id when the save succeeded or found the article already saved; null on any other refusal. */
function savedArticleId(outcome: SaveOutcome): string | null {
  if (outcome.ok) return outcome.id || null
  return outcome.failure.problem === 'exists' ? outcome.failure.existingId || null : null
}

function FeedItemFooter({
  item,
  hydrated,
  state,
  dismissing,
  dismissFailed,
  onSave,
  onDismiss,
}: {
  item: FeedItemView
  hydrated: boolean
  state: State
  dismissing: boolean
  dismissFailed: boolean
  onSave: (url: string) => void
  onDismiss: () => void
}) {
  const { t, i18n } = useLingui()
  const saving = state.kind === 'saving'

  return (
    <>
      {hydrated && state.kind !== 'saved' && (
        <div className="mt-4 flex flex-wrap gap-2">
          {item.url && (
            <button
              type="button"
              className={cn(action, 'bg-accent-fill text-on-accent hover:brightness-105')}
              disabled={saving || dismissing}
              aria-busy={saving || undefined}
              onClick={() => item.url && onSave(item.url)}
              data-testid="feed-item-save"
            >
              {t`Save`}
              <span className="sr-only"> {item.title}</span>
            </button>
          )}
          <button
            type="button"
            className={cn(action, 'border border-line bg-surface text-ink hover:border-accent-line hover:bg-panel')}
            disabled={saving || dismissing}
            onClick={onDismiss}
            data-testid="feed-item-dismiss"
          >
            {t`Dismiss`}
            <span className="sr-only"> {item.title}</span>
          </button>
        </div>
      )}
      <p className="mt-2 text-[14.5px] text-muted empty:hidden" aria-live="polite" data-testid="feed-item-status">
        {state.kind === 'saving' && t(progressText(state.progress))}
        {state.kind === 'saved' && (
          <>
            {t`Saved.`}{' '}
            <AppLink
              href={privateBookHref(state.articleId)}
              preload={false}
              className={`${link} text-ink`}
              data-testid="feed-item-read"
            >
              {t`Read it`}
            </AppLink>
          </>
        )}
      </p>
      {state.kind === 'error' && (
        <p className="mt-2 text-[14.5px] text-red-700 dark:text-red-300" role="alert" data-testid="feed-item-error">
          {t(articleFailureText(state.failure, i18n))}
        </p>
      )}
      {dismissFailed && (
        <p className="mt-2 text-[14.5px] text-red-700 dark:text-red-300" role="alert" data-testid="feed-item-error">
          {t`Couldn’t dismiss it. Try again.`}
        </p>
      )}
    </>
  )
}

/**
 * A new post: its title linked to the site, the feed's name, the date and two lines of summary. Save makes it an
 * article through the same save as a pasted address; Dismiss takes it off the Feed. Without JavaScript (`hydrated`
 * false) the buttons are left out, and the page says the Feed needs it.
 */
export function FeedItemCard({
  item,
  hydrated,
  imageBytesUsed,
  limits,
  onDismissed,
}: {
  item: FeedItemView
  hydrated: boolean
  imageBytesUsed: number
  limits: InstanceLimits
  onDismissed: (id: string) => void
}) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [dismissing, setDismissing] = useState(false)
  const [dismissFailed, setDismissFailed] = useState(false)

  const save = async (url: string) => {
    setState({ kind: 'saving', progress: { stage: 'fetching' } })
    try {
      const { saveArticle, steps } = await loadSaver()
      const outcome = await saveArticle(
        url,
        steps,
        { imageBytesUsed, userPictureBytes: limits.userPictureBytes },
        (progress) => setState({ kind: 'saving', progress }),
      )
      const articleId = savedArticleId(outcome)
      if (!articleId) {
        setState({ kind: 'error', failure: outcome.ok ? { problem: 'failed' } : outcome.failure })
        return
      }
      /** The article is saved either way; a post that couldn't be marked comes back, and saving it again finds it. */
      await setFeedItem(item.id, 'saved', articleId)
      setState({ kind: 'saved', articleId })
    } catch {
      setState({ kind: 'error', failure: { problem: 'failed' } })
    }
  }

  const dismiss = async () => {
    setDismissing(true)
    const done = await setFeedItem(item.id, 'dismissed')
    setDismissing(false)
    setDismissFailed(!done)
    if (done) onDismissed(item.id)
  }

  return (
    <li className="rounded-[22px] border border-line bg-surface p-5 md:p-6" data-testid="feed-item" data-key={item.id}>
      <h3 className="font-display text-[19px] leading-snug font-bold tracking-[-0.01em] break-words text-ink">
        {item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="underline-offset-4 hover:text-accent hover:underline"
            data-testid="feed-item-link"
          >
            {item.title}
          </a>
        ) : (
          item.title
        )}
      </h3>
      <p className="mt-1.5 text-[14px] text-muted" data-testid="feed-item-source">
        {item.feedTitle}
        {item.author && ` · ${item.author}`}
        {item.publishedAt && (
          <>
            {' · '}
            <LocalDate iso={item.publishedAt} />
          </>
        )}
      </p>
      {item.summary && (
        <p className="mt-2 line-clamp-2 text-[15px] leading-relaxed text-body" data-testid="feed-item-summary">
          {item.summary}
        </p>
      )}
      <FeedItemFooter
        item={item}
        hydrated={hydrated}
        state={state}
        dismissing={dismissing}
        dismissFailed={dismissFailed}
        onSave={(url) => void save(url)}
        onDismiss={() => void dismiss()}
      />
    </li>
  )
}
