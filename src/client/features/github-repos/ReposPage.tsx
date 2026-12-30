import { Trans, useLingui } from '@lingui/react/macro'
import { type ReactNode, useEffect, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Button, Notice, TextField } from '~/client/features/account/ui'
import { Modal } from '~/client/features/admin/ConfirmDialog'
import { forgetUnlistedRepoCopies } from '~/client/features/offline/reconcile'
import type { ReposState, RepoView } from '~/shared/github-repos/contract'
import { parseRepoUrl } from '~/shared/github-repos/github-url'
import { intlLocale } from '~/shared/i18n/intl-locale'
import {
  agoMessage,
  canRetry,
  countMessage,
  EMPTY_LIST_TEXT,
  GONE_TEXT,
  OFFLINE_EMPTY_LIST_TEXT,
  OFFLINE_LIST_TEXT,
  type RepoProblem,
  refLabel,
  refName,
  refreshedMessage,
  removeQuestion,
  repoProblemMessage,
  shortSha,
} from './repo-messages'
import { type RepoFailure, repoHref } from './repos-client'
import { useRepos } from './use-repos'

function Ago({ iso }: { iso: string }) {
  const { t, i18n } = useLingui()
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString(intlLocale(i18n.locale))} suppressHydrationWarning>
      {t(agoMessage(iso))}
    </time>
  )
}

const code = 'rounded bg-inset px-1.5 py-0.5 font-mono text-[0.9em] text-ink'

export function RefLine({ repo }: { repo: RepoView }) {
  const { t } = useLingui()
  const name = refName(repo)
  return (
    <>
      {t(refLabel(repo))} <code className={code}>{repo.refKind === 'commit' ? shortSha(name) : name}</code>
    </>
  )
}

export function VersionLine({ repo }: { repo: RepoView }) {
  const sha = shortSha(repo.commit)
  const checked = <Ago iso={repo.checkedAt} />
  return (
    <Trans>
      Updated to <code className={code}>{sha}</code> · checked {checked}
    </Trans>
  )
}

export function RepoErrorNotice({
  problem,
  retryAt,
  id,
  'data-testid': testId,
  children,
}: {
  problem: RepoProblem
  retryAt?: string | null
  id?: string
  'data-testid': string
  children?: ReactNode
}) {
  const { t, i18n } = useLingui()
  return (
    <Notice kind="error" id={id} data-testid={testId}>
      {t(repoProblemMessage(problem, retryAt, { locale: i18n.locale }))}
      {children}
    </Notice>
  )
}

interface Problem {
  problem: RepoProblem
  retryAt?: string | null
}

const problemOf = (failure: RepoFailure | undefined, problem: RepoProblem): Problem => ({
  problem,
  retryAt: failure?.retryAt,
})

function AddForm({ onAdd }: { onAdd: ReturnType<typeof useRepos>['add'] }) {
  const { t } = useLingui()
  const [url, setUrl] = useState('')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<(Problem & { existingId?: string }) | null>(null)

  const submit = async () => {
    const parsed = parseRepoUrl(url)
    if (!parsed.ok) {
      setError({ problem: parsed.reason })
      return
    }
    setChecking(true)
    setError(null)
    const result = await onAdd(url)
    setChecking(false)
    if (result.ok) setUrl('')
    else setError({ ...problemOf(result.failure, result.problem), existingId: result.failure?.existingId })
  }

  return (
    <form
      className="mt-8"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <TextField
          label={t`Repository address`}
          name="url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={t`https://github.com/owner/repository`}
          className="min-w-0 flex-1"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'repos-add-error' : undefined}
          data-testid="repos-url"
        />
        <Button data-testid="repos-add" disabled={checking} aria-busy={checking || undefined} className="shrink-0">
          {checking ? t`Checking…` : t`Add`}
        </Button>
      </div>
      {error && (
        <RepoErrorNotice
          problem={error.problem}
          retryAt={error.retryAt}
          id="repos-add-error"
          data-testid="repos-add-error"
        >
          {error.problem === 'exists' && error.existingId && (
            <>
              {' '}
              <AppLink
                href={repoHref(error.existingId)}
                className="font-semibold underline underline-offset-2"
                data-testid="repos-open-existing"
              >
                {t`Open it`}
              </AppLink>
            </>
          )}
          {canRetry(error.problem) && (
            <>
              {' '}
              <button
                type="button"
                className="font-semibold underline underline-offset-2"
                onClick={() => void submit()}
                data-testid="repos-add-retry"
              >
                {t`Retry`}
              </button>
            </>
          )}
        </RepoErrorNotice>
      )}
    </form>
  )
}

function RepoCard({
  repo,
  path,
  offline,
  onRefresh,
  onRemove,
}: {
  repo: RepoView
  path: string | undefined
  offline: boolean
  onRefresh: ReturnType<typeof useRepos>['refresh']
  onRemove: (repo: RepoView) => void
}) {
  const { t } = useLingui()
  const [refreshing, setRefreshing] = useState(false)
  const [status, setStatus] = useState<{ changed: boolean } | null>(null)
  const [error, setError] = useState<Problem | null>(null)

  const refresh = async () => {
    setRefreshing(true)
    setError(null)
    setStatus(null)
    const result = await onRefresh(repo.id)
    setRefreshing(false)
    if (result.ok) setStatus({ changed: result.value.changed })
    else setError(problemOf(result.failure, result.problem))
  }

  return (
    <li className="rounded-[22px] border border-line bg-surface p-5 md:p-6" data-testid="repo-card" data-key={repo.id}>
      <h2 className="font-display text-[20px] font-bold tracking-[-0.01em] text-ink break-words">
        <AppLink
          href={repoHref(repo.id, path)}
          className="underline-offset-4 hover:text-accent hover:underline"
          data-testid="repo-open"
        >
          {repo.owner}/{repo.name}
        </AppLink>
      </h2>
      {repo.description && <p className="mt-2 text-[15px] leading-relaxed text-body">{repo.description}</p>}
      <p className="mt-3 text-[14px] text-muted">
        <RefLine repo={repo} />
      </p>
      <p className="mt-1 text-[14px] text-muted">
        <VersionLine repo={repo} />
      </p>
      {repo.goneAt && (
        <Notice kind="warning" data-testid="repo-gone">
          {t(GONE_TEXT)}
        </Notice>
      )}
      {status && (
        <Notice kind="success" data-testid="repo-refreshed">
          {t(refreshedMessage(status.changed, repo.commit))}
        </Notice>
      )}
      {error && <RepoErrorNotice problem={error.problem} retryAt={error.retryAt} data-testid="repo-error" />}
      {!offline && (
        <div className="mt-4 flex flex-wrap gap-3">
          <Button
            type="button"
            variant="secondary"
            disabled={refreshing}
            aria-busy={refreshing || undefined}
            onClick={() => void refresh()}
            data-testid="repo-refresh"
          >
            {refreshing ? t`Refreshing…` : t`Refresh`}
          </Button>
          <Button type="button" variant="danger" onClick={() => onRemove(repo)} data-testid="repo-remove">
            {t`Remove`}
          </Button>
        </div>
      )}
    </li>
  )
}

function RemoveDialog({
  repo,
  onClose,
  onRemove,
}: {
  repo: RepoView | null
  onClose: () => void
  onRemove: ReturnType<typeof useRepos>['remove']
}) {
  const { t } = useLingui()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<Problem | null>(null)
  const confirm = async () => {
    if (!repo) return
    setSending(true)
    setError(null)
    const result = await onRemove(repo.id)
    setSending(false)
    if (result.ok) onClose()
    else setError(problemOf(result.failure, result.problem))
  }
  return (
    <Modal
      open={repo !== null}
      labelledBy="repo-remove-title"
      onClose={() => {
        setError(null)
        onClose()
      }}
    >
      {repo && (
        <>
          <h2 id="repo-remove-title" className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">
            {t`Remove repository`}
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">{t(removeQuestion(repo))}</p>
          {error && <RepoErrorNotice problem={error.problem} retryAt={error.retryAt} data-testid="repo-remove-error" />}
          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              type="button"
              variant="danger"
              disabled={sending}
              aria-busy={sending || undefined}
              onClick={() => void confirm()}
              data-testid="repo-remove-confirm"
            >
              {t`Remove`}
            </Button>
            <Button type="button" variant="secondary" onClick={onClose} data-testid="repo-remove-cancel">
              {t`Cancel`}
            </Button>
          </div>
        </>
      )}
    </Modal>
  )
}

function ReposList({ initial, offline }: { initial: readonly RepoView[]; offline: boolean }) {
  const { t } = useLingui()
  const { repos, paths, add, refresh, remove } = useRepos(initial)
  const [removing, setRemoving] = useState<RepoView | null>(null)
  const listed = repos.map((r) => r.id).join(' ')
  useEffect(() => {
    if (!offline) void forgetUnlistedRepoCopies(listed ? listed.split(' ') : [])
  }, [listed, offline])
  return (
    <>
      {offline ? (
        <Notice kind="warning" data-testid="repos-offline">
          {t(OFFLINE_LIST_TEXT)}
        </Notice>
      ) : (
        <>
          <AddForm onAdd={add} />
          <p className="mt-10 text-[14px] font-medium text-muted" data-testid="repos-count">
            {t(countMessage(repos.length))}
          </p>
        </>
      )}
      {repos.length === 0 ? (
        <p className="mt-4 text-[15px] text-body" data-testid="repos-empty">
          {t(offline ? OFFLINE_EMPTY_LIST_TEXT : EMPTY_LIST_TEXT)}
        </p>
      ) : (
        <ul className="mt-4 flex flex-col gap-4">
          {repos.map((repo) => (
            <RepoCard
              key={repo.id}
              repo={repo}
              path={paths[repo.id]}
              offline={offline}
              onRefresh={refresh}
              onRemove={setRemoving}
            />
          ))}
        </ul>
      )}
      <RemoveDialog repo={removing} onClose={() => setRemoving(null)} onRemove={remove} />
    </>
  )
}

export function ReposPage({ state, offline = false }: { state: ReposState; offline?: boolean }) {
  const { t } = useLingui()
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Repositories`}
      titleTestId="repos-title"
      lead={t`Read public GitHub repositories here. Folio shows them as they were at the last refresh, and never changes anything on GitHub.`}
    >
      {state.state === 'ready' ? (
        <ReposList
          key={state.repos.map((r) => `${r.id}@${r.checkedAt}`).join()}
          initial={state.repos}
          offline={offline}
        />
      ) : (
        <RepoErrorNotice problem={state.state === 'signed_out' ? 'signed_out' : 'failed'} data-testid="repos-error" />
      )}
    </AccountPage>
  )
}
