import { useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { Button, Notice, TextField } from '~/client/features/account/ui'
import { parseArticleUrl } from '~/shared/articles/article-url'
import { type FollowFailure, followFeed } from './feed-client'
import { followProblemText } from './feed-messages'

type State =
  | { kind: 'idle' }
  | { kind: 'following' }
  | { kind: 'followed'; title: string }
  | { kind: 'error'; failure: FollowFailure }

/** One field for a feed's or a site's address, and Follow; the page loads again with the feed and its posts. */
export function FollowFeedForm({ max, testHosts }: { max: number; testHosts: readonly string[] }) {
  const { t, i18n } = useLingui()
  const router = useRouter()
  const [url, setUrl] = useState('')
  const [state, setState] = useState<State>({ kind: 'idle' })
  const following = state.kind === 'following'

  const submit = async () => {
    const parsed = parseArticleUrl(url, { ownHosts: [window.location.hostname], testHosts })
    if (!parsed.ok) {
      setState({ kind: 'error', failure: { problem: parsed.reason } })
      return
    }
    setState({ kind: 'following' })
    const result = await followFeed(url)
    if (!result.ok) {
      setState({ kind: 'error', failure: result.failure })
      return
    }
    await router.invalidate()
    setUrl('')
    setState({ kind: 'followed', title: result.feed.title })
  }

  const followedText = (title: string) => t`Following ${title}.`
  const failure = state.kind === 'error' ? state.failure : null
  return (
    <form
      className="mt-8"
      noValidate
      aria-label={t`Follow a feed`}
      data-testid="feed-follow"
      onSubmit={(event) => {
        event.preventDefault()
        if (!following) void submit()
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <TextField
          label={t`Follow a feed`}
          hint={t`A feed’s address, or a site’s that links to one.`}
          name="url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={t`https://example.com/feed.xml`}
          className="min-w-0 flex-1"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={failure ? true : undefined}
          aria-describedby={failure ? 'feed-follow-error' : undefined}
          data-testid="feed-follow-url"
        />
        <Button
          data-testid="feed-follow-submit"
          disabled={following}
          aria-busy={following || undefined}
          className="shrink-0"
        >
          {t`Follow`}
        </Button>
      </div>
      <p className="mt-3 min-h-[1.5em] text-[14.5px] text-muted" aria-live="polite" data-testid="feed-follow-progress">
        {following && t`Looking for the feed…`}
        {state.kind === 'followed' && followedText(state.title)}
      </p>
      {failure && (
        <Notice kind="error" id="feed-follow-error" data-testid="feed-follow-error">
          {t(
            followProblemText(
              { ...failure, max: failure.problem === 'quota' ? (failure.max ?? max) : failure.max },
              undefined,
              i18n.locale,
            ),
          )}
        </Notice>
      )}
    </form>
  )
}
