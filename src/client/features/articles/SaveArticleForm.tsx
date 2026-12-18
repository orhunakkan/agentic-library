import { useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { Button, Notice, TextField } from '~/client/features/account/ui'
import { takeSharedLink } from '~/client/features/import/shared-files'
import { parseArticleUrl } from '~/shared/articles/article-url'
import type { ArticleView } from '~/shared/articles/contract'
import { privateBookHref } from '~/shared/content/private-book'
import type { InstanceLimits } from '~/shared/limits/limits'
import { articleFailureText, canRetry, progressText, type SaveStage, savedText } from './article-messages'
import { loadSaver } from './article-saver'
import type { ArticleFailure } from './articles-client'

type State =
  | { kind: 'idle' }
  | { kind: 'saving'; progress: SaveStage }
  | { kind: 'saved'; id: string; failed: number; capped: number }
  | { kind: 'error'; failure: ArticleFailure }

const link = 'font-semibold underline underline-offset-2'

function SaveStatus({ state, readHref }: { state: State; readHref: (id: string) => string }) {
  const { t, i18n } = useLingui()
  return (
    <p className="mt-3 min-h-[1.5em] text-[14.5px] text-muted" aria-live="polite" data-testid="articles-progress">
      {state.kind === 'saving' && t(progressText(state.progress))}
      {state.kind === 'saved' && (
        <>
          {t(savedText(state.failed, state.capped, i18n.locale))}{' '}
          <AppLink
            href={readHref(state.id)}
            preload={false}
            className={`${link} text-ink`}
            data-testid="articles-read-new"
          >
            {t`Read it`}
          </AppLink>
        </>
      )}
    </p>
  )
}

function SaveFailureNotice({
  failure,
  max,
  readHref,
  onRetry,
}: {
  failure: ArticleFailure
  max: number
  readHref: (id: string) => string
  onRetry: () => void
}) {
  const { t, i18n } = useLingui()
  const limit = failure.problem === 'quota' ? (failure.max ?? max) : failure.max
  return (
    <Notice kind="error" id="articles-error" data-testid="articles-error">
      {t(articleFailureText(failure, i18n, limit))}
      {failure.problem === 'not_html' && (
        <>
          {' '}
          <AppLink href="/account/books" className={link} data-testid="articles-my-books">
            {t`My books`}
          </AppLink>
        </>
      )}
      {failure.problem === 'exists' && failure.existingId && (
        <>
          {' '}
          <AppLink
            href={readHref(failure.existingId)}
            preload={false}
            className={link}
            data-testid="articles-open-existing"
          >
            {t`Read it`}
          </AppLink>
        </>
      )}
      {canRetry(failure.problem) && (
        <>
          {' '}
          <button type="button" className={link} onClick={onRetry} data-testid="articles-retry">
            {t`Retry`}
          </button>
        </>
      )}
    </Notice>
  )
}

export function SaveArticleForm({
  initialUrl = '',
  shareId,
  max,
  testHosts,
  imageBytesUsed,
  limits,
  articles,
}: {
  initialUrl?: string
  /**
   * The share the page was opened from. When the service worker marked it as coming from the share sheet, `initialUrl`
   * is saved once on mount without a click; otherwise it only fills the field, as a link from another site would.
   */
  shareId?: string
  max: number
  testHosts: readonly string[]
  imageBytesUsed: number
  limits: InstanceLimits
  articles: readonly ArticleView[]
}) {
  const { t } = useLingui()
  const router = useRouter()
  const [url, setUrl] = useState(initialUrl)
  const [state, setState] = useState<State>({ kind: 'idle' })
  const saving = state.kind === 'saving'
  const readHref = (id: string) => articles.find((a) => a.id === id)?.readHref ?? privateBookHref(id)

  const submit = async () => {
    const parsed = parseArticleUrl(url, { ownHosts: [window.location.hostname], testHosts })
    if (!parsed.ok) {
      setState({ kind: 'error', failure: { problem: parsed.reason } })
      return
    }
    setState({ kind: 'saving', progress: { stage: 'fetching' } })
    try {
      const { saveArticle, steps } = await loadSaver()
      const outcome = await saveArticle(
        url,
        steps,
        { imageBytesUsed, userPictureBytes: limits.userPictureBytes },
        (progress) => setState({ kind: 'saving', progress }),
      )
      if (!outcome.ok) {
        setState({ kind: 'error', failure: outcome.failure })
        return
      }
      await router.invalidate()
      setUrl('')
      setState({ kind: 'saved', id: outcome.id, failed: outcome.failed, capped: outcome.capped })
    } catch {
      setState({ kind: 'error', failure: { problem: 'failed' } })
    }
  }

  const autoSaved = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a share is saved once, on mount, with the address it brought; a later submit adds nothing.
  useEffect(() => {
    if (!shareId || !initialUrl || autoSaved.current) return
    autoSaved.current = true
    /** Takes the share out of the page's address, so a reload doesn't save it again. */
    void router.navigate({ to: '/account/articles', replace: true })
    void takeSharedLink(shareId)
      .catch(() => false)
      .then((marked) => {
        if (marked) void submit()
      })
  }, [shareId, initialUrl, router])

  const failure = state.kind === 'error' ? state.failure : null
  return (
    <form
      className="mt-8"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!saving) void submit()
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <TextField
          label={t`Article address`}
          name="url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={t`https://example.com/a-long-read`}
          className="min-w-0 flex-1"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={failure ? true : undefined}
          aria-describedby={failure ? 'articles-error' : undefined}
          data-testid="articles-url"
        />
        <Button data-testid="articles-save" disabled={saving} aria-busy={saving || undefined} className="shrink-0">
          {t`Save`}
        </Button>
      </div>
      <SaveStatus state={state} readHref={readHref} />
      {failure && <SaveFailureNotice failure={failure} max={max} readHref={readHref} onRetry={() => void submit()} />}
    </form>
  )
}
