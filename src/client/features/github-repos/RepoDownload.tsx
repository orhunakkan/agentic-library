import type { I18n, MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react/macro'
import { useLoaderData } from '@tanstack/react-router'
import { ArrowDownToLine, CircleCheck } from 'lucide-react'
import { type RefObject, useEffect, useRef } from 'react'
import { useToast } from '~/client/components/Toast'
import { Notice } from '~/client/features/account/ui'
import { type RepoDownloadProblem, useRepoDownload } from '~/client/features/offline/use-repo-download'
import type { RepoView } from '~/shared/github-repos/contract'
import {
  DOWNLOAD_FAILED_TEXT,
  DOWNLOAD_REMOVED_TOAST,
  DOWNLOAD_SIGN_OUT_NOTE,
  DOWNLOAD_TEXT,
  DOWNLOAD_UPDATED_TOAST,
  DOWNLOADED_TOAST,
  downloadedMessage,
  downloadingLabel,
  noRoomMessage,
  olderDownloadMessage,
  picturesSkippedMessage,
  tooLargeMessage,
  UPDATE_DOWNLOAD_TEXT,
} from './repo-messages'

const SECONDARY =
  'inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel'
const TEXT_BUTTON =
  'rounded-md text-[14.5px] font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-current'

function problemMessage(problem: RepoDownloadProblem, i18n: I18n): MessageDescriptor {
  if (problem.kind === 'too_large') return tooLargeMessage(problem.tooLarge, i18n)
  if (problem.kind === 'no_room') return noRoomMessage(problem.bytes, i18n)
  return DOWNLOAD_FAILED_TEXT
}

function Problem({ problem }: { problem: RepoDownloadProblem | null }) {
  const { t, i18n } = useLingui()
  if (!problem) return null
  return (
    <div className="basis-full">
      <Notice kind={problem.kind === 'failed' ? 'error' : 'warning'} data-testid="repo-download-problem">
        {t(problemMessage(problem, i18n))}
      </Notice>
    </div>
  )
}

/**
 * Downloads a saved repository for offline browsing, shows the download's progress, and removes it. When the
 * repository has moved on since, it says the copy is older and offers to update it, by hand: a repository can be large.
 */
export function RepoDownload({ repo }: { repo: RepoView }) {
  const nav = useLoaderData({ from: '__root__' })
  const { state, download, cancel, remove } = useRepoDownload(repo.id, nav)
  const { t } = useLingui()
  const toast = useToast()
  const focusNext = useRef<'cancel' | 'remove' | 'download' | null>(null)
  const downloadRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const removeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    const el = { cancel: cancelRef, remove: removeRef, download: downloadRef }[target].current
    if (!el) return
    focusNext.current = null
    el.focus()
  })

  if (state.kind === 'unavailable') return null

  /** Downloads the copy, or updates the one kept here, which stays until the new one is whole. */
  const start = async (update: boolean) => {
    focusNext.current = 'cancel'
    const outcome = await download()
    focusNext.current = outcome?.result === 'ok' || update ? 'remove' : 'download'
    if (outcome?.result === 'ok') toast(t(update ? DOWNLOAD_UPDATED_TOAST : DOWNLOADED_TOAST))
  }

  if (state.kind === 'idle')
    return (
      <div className="flex basis-full flex-wrap items-center gap-x-4 gap-y-2">
        <button
          ref={downloadRef}
          type="button"
          onClick={() => void start(false)}
          className={SECONDARY}
          data-testid="repo-download-offline"
        >
          <ArrowDownToLine className="size-4" aria-hidden />
          {t(DOWNLOAD_TEXT)}
        </button>
        <Problem problem={state.problem} />
      </div>
    )

  if (state.kind === 'downloading') {
    const { percent } = state
    return (
      <div className="flex basis-full flex-wrap items-center gap-3">
        <span className="text-[14.5px] font-semibold text-ink tabular-nums" data-testid="repo-download-progress">
          {t`Downloading… ${percent}%`}
        </span>
        <progress
          value={state.percent}
          max={100}
          aria-label={t(downloadingLabel(repo))}
          className="h-1.5 w-24 overflow-hidden rounded-full accent-accent"
        />
        <button
          ref={cancelRef}
          type="button"
          onClick={cancel}
          className={TEXT_BUTTON}
          data-testid="repo-download-cancel"
        >
          {t`Cancel`}
        </button>
      </div>
    )
  }

  return (
    <DownloadedView
      repo={repo}
      state={state}
      removeRef={removeRef}
      onUpdate={() => void start(true)}
      onRemove={async () => {
        focusNext.current = 'download'
        await remove()
        toast(t(DOWNLOAD_REMOVED_TOAST))
      }}
    />
  )
}

function DownloadedView({
  repo,
  state,
  removeRef,
  onUpdate,
  onRemove,
}: {
  repo: RepoView
  state: Extract<ReturnType<typeof useRepoDownload>['state'], { kind: 'downloaded' }>
  removeRef: RefObject<HTMLButtonElement | null>
  onUpdate: () => void
  onRemove: () => Promise<void>
}) {
  const { t, i18n } = useLingui()
  const older = state.commit !== repo.commit
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-4 gap-y-2">
      {older && (
        <button type="button" onClick={onUpdate} className={SECONDARY} data-testid="repo-download-update">
          <ArrowDownToLine className="size-4" aria-hidden />
          {t(UPDATE_DOWNLOAD_TEXT)}
        </button>
      )}
      <span
        className="inline-flex items-center gap-2 text-[15px] font-semibold text-ink"
        data-testid="repo-download-done"
      >
        <CircleCheck className="size-[18px] text-accent" aria-hidden />
        {t(downloadedMessage(state.bytes, i18n))}
      </span>
      <button
        ref={removeRef}
        type="button"
        onClick={() => void onRemove()}
        className={TEXT_BUTTON}
        data-testid="repo-download-remove"
      >
        {t`Remove download`}
      </button>
      {older && (
        <p className="basis-full text-[14px] text-body" data-testid="repo-download-older">
          {t(olderDownloadMessage(state.commit))}
        </p>
      )}
      {state.picturesSkipped && (
        <p className="basis-full text-[14px] text-body" data-testid="repo-download-no-pictures">
          {t(picturesSkippedMessage(i18n))}
        </p>
      )}
      <p className="basis-full text-[14px] text-muted" data-testid="repo-download-note">
        {t(DOWNLOAD_SIGN_OUT_NOTE)}
      </p>
      <Problem problem={state.problem} />
    </div>
  )
}
