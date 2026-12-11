import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { reloadOnReturn } from '~/client/lib/optimistic-collection'
import { getRepoHighlights } from '~/server/account-functions'
import { RepoHighlightList } from './repo-highlight-list'
import * as client from './repo-highlights-client'

/**
 * The reader's highlights in one repository, while `enabled` (online, and the repository has files). Its changes go
 * through the list, which shows each at once and sends it in the background.
 */
export function useRepoHighlights(repoId: string, enabled: boolean) {
  const toast = useToast()
  const { i18n } = useLingui()
  /** The latest toast and language, read when a change is refused or done, long after the list was made. */
  const toastRef = useRef({ toast, i18n })
  toastRef.current = { toast, i18n }
  const list = useMemo(
    () =>
      new RepoHighlightList(
        repoId,
        {
          load: (repo) => getRepoHighlights({ data: { repo } }),
          create: client.createRepoHighlight,
          update: client.updateRepoHighlight,
          remove: client.deleteRepoHighlight,
          toast: (message) => toastRef.current.toast(toastRef.current.i18n._(message)),
        },
        'off',
      ),
    [repoId],
  )
  const snapshot = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)
  useEffect(() => {
    list.start({ signedIn: true, embedded: !enabled })
    return enabled ? reloadOnReturn(() => void list.load()) : undefined
  }, [list, enabled])
  return { list, ...snapshot }
}

export type RepoHighlights = ReturnType<typeof useRepoHighlights>
