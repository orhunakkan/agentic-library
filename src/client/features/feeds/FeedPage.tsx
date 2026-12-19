import { useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { AccountPage, Notice } from '~/client/features/account/ui'
import { cn } from '~/client/lib/cn'
import { useMounted } from '~/client/lib/use-mounted'
import type { FeedState, FeedView } from '~/shared/feeds/contract'
import { FeedItemCard } from './FeedItemCard'
import { FollowFeedForm } from './FollowFeedForm'
import { dismissAllItems } from './feed-client'
import {
  checkedText,
  EMPTY_FOLLOWING,
  EMPTY_ITEMS,
  FEED_DONE_TEXT,
  FEED_INTRO,
  FEED_NEEDS_JAVASCRIPT,
  FEED_NOTICE_TEXT,
  type FeedDone,
  type FeedError,
  feedStatusText,
} from './feed-messages'

export type FeedNotice = FeedDone | FeedError

/** How long after a page that started a check it loads again, to show what the check found. */
export const RELOAD_AFTER_CHECK_MS = 20_000

const isDone = (notice: FeedNotice): notice is FeedDone => Object.hasOwn(FEED_DONE_TEXT, notice)

const heading = 'font-display text-[22px] font-bold tracking-[-0.02em] text-ink'
const quietButton =
  'inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface px-4 text-[14px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel disabled:cursor-not-allowed disabled:opacity-50'

export function FeedPage({ state, notice }: { state: FeedState; notice?: FeedNotice }) {
  const { t } = useLingui()
  const hydrated = useMounted()
  return (
    <AccountPage eyebrow={t`Account`} title={t`Feed`} titleTestId="feed-title" lead={t(FEED_INTRO)}>
      {notice && (
        <Notice kind={isDone(notice) ? 'success' : 'error'} data-testid="feed-notice">
          {t(isDone(notice) ? FEED_DONE_TEXT[notice] : FEED_NOTICE_TEXT[notice])}
        </Notice>
      )}
      {state.state === 'ready' ? (
        <ReadyFeed state={state} hydrated={hydrated} />
      ) : (
        <Notice kind="error" data-testid="feed-error">
          {state.state === 'signed_out'
            ? t`You’re signed out. Sign in again to see your Feed.`
            : t`Something went wrong. Try again in a few minutes.`}
        </Notice>
      )}
    </AccountPage>
  )
}

function ReadyFeed({ state, hydrated }: { state: Extract<FeedState, { state: 'ready' }>; hydrated: boolean }) {
  const { t } = useLingui()
  const router = useRouter()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [dismissingAll, setDismissingAll] = useState(false)
  const [dismissAllFailed, setDismissAllFailed] = useState(false)
  const items = state.items.filter((item) => !hidden.has(item.id))

  // biome-ignore lint/correctness/useExhaustiveDependencies: a check started when the page opened is shown once, by one reload; the reloaded page starts none.
  useEffect(() => {
    if (!state.checking) return
    const timer = setTimeout(() => void router.invalidate(), RELOAD_AFTER_CHECK_MS)
    return () => clearTimeout(timer)
  }, [state.checking])

  const hide = (ids: readonly string[]) => setHidden((now) => new Set([...now, ...ids]))

  const dismissAll = async () => {
    setDismissingAll(true)
    const dismissed = await dismissAllItems(state.listedAt)
    setDismissingAll(false)
    setDismissAllFailed(dismissed === null)
    if (dismissed !== null) {
      hide(items.map((item) => item.id))
      void router.invalidate()
    }
  }

  return (
    <>
      {hydrated ? (
        <FollowFeedForm max={state.max} testHosts={state.testHosts} />
      ) : (
        <p className="mt-8 text-[14.5px] font-medium text-ink" data-testid="feed-needs-javascript">
          {t(FEED_NEEDS_JAVASCRIPT)}
        </p>
      )}
      <section aria-labelledby="feed-new-title" className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="feed-new-title" className={heading}>
            {t`New posts`}
          </h2>
          {hydrated && items.length > 0 && (
            <button
              type="button"
              className={quietButton}
              disabled={dismissingAll}
              onClick={() => void dismissAll()}
              data-testid="feed-dismiss-all"
            >
              {t`Dismiss all`}
            </button>
          )}
        </div>
        {state.checking && (
          <p className="mt-2 text-[14px] text-muted" role="status" data-testid="feed-checking">
            {t`Checking your feeds for new posts…`}
          </p>
        )}
        {dismissAllFailed && (
          <p
            className="mt-2 text-[14.5px] text-red-700 dark:text-red-300"
            role="alert"
            data-testid="feed-dismiss-all-error"
          >
            {t`Couldn’t dismiss them. Try again.`}
          </p>
        )}
        {items.length === 0 ? (
          <p className="mt-4 text-[15px] text-body" data-testid="feed-empty-items">
            {t(EMPTY_ITEMS)}
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-4" data-testid="feed-items">
            {items.map((item) => (
              <FeedItemCard
                key={item.id}
                item={item}
                hydrated={hydrated}
                imageBytesUsed={state.imageBytesUsed}
                limits={state.limits}
                onDismissed={(id) => hide([id])}
              />
            ))}
          </ul>
        )}
      </section>
      <FollowingSection feeds={state.feeds} />
    </>
  )
}

function FollowingSection({ feeds }: { feeds: readonly FeedView[] }) {
  const { t } = useLingui()
  return (
    <section aria-labelledby="feed-list-title" className="mt-12">
      <h2 id="feed-list-title" className={heading}>
        {t`Following`}
      </h2>
      {feeds.length === 0 ? (
        <p className="mt-4 text-[15px] text-body" data-testid="feed-empty-list">
          {t(EMPTY_FOLLOWING)}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-line rounded-[22px] border border-line bg-surface" data-testid="feed-list">
          {feeds.map((feed) => (
            <FeedRow key={feed.id} feed={feed} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** A feed followed, with when it was checked, what is wrong with it, and Unfollow: a plain form post. */
function FeedRow({ feed }: { feed: FeedView }) {
  const { t, i18n } = useLingui()
  const status = feedStatusText(feed)
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-4" data-testid="feed-row" data-key={feed.id}>
      <div className="min-w-0 flex-[1_1_280px]">
        <p className="font-semibold break-words text-ink">
          <a
            href={feed.siteUrl ?? feed.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="underline-offset-4 hover:text-accent hover:underline"
          >
            {feed.title}
          </a>
        </p>
        <p className="mt-1 text-[14px] text-muted" suppressHydrationWarning>
          {t(checkedText(i18n.locale, feed.checkedAt))}
        </p>
        {status && (
          <p
            className={cn('mt-1 text-[14px]', feed.stopped ? 'text-red-700 dark:text-red-300' : 'text-body')}
            data-testid="feed-row-status"
          >
            {t(status)}
          </p>
        )}
      </div>
      <form method="post" action="/account/feed">
        <input type="hidden" name="intent" value="unfollow" />
        <input type="hidden" name="id" value={feed.id} />
        <button type="submit" className={quietButton} data-testid="feed-unfollow" data-key={feed.id}>
          {t`Unfollow`}
          <span className="sr-only"> {feed.title}</span>
        </button>
      </form>
    </li>
  )
}
