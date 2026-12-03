import { useRouteContext } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isEmbedded } from '~/client/lib/embed'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { type AudioDownloadResult, downloadAudiobook } from './audio-download'
import { canKeepAudio, listAudioCopies, removeAudioCopy } from './audio-store'

export type AudioDownloadState =
  | { kind: 'unavailable' }
  | { kind: 'idle' }
  | { kind: 'downloading'; percent: number }
  | { kind: 'downloaded'; bytes: number }

export function useAudioDownload(page: PrivateAudiobookPage, nav: unknown) {
  const [state, setState] = useState<AudioDownloadState>({ kind: 'unavailable' })
  const account = useRouteContext({ from: '__root__' }).viewer?.username ?? null
  const controller = useRef<AbortController | null>(null)
  const { id } = page
  /** The audiobook whose answers may still change the state: none once unmounted, so a late answer is dropped. */
  const shown = useRef<string | null>(null)

  useEffect(() => {
    shown.current = id
    if (isEmbedded() || !account) return
    void (async () => {
      if (!(await canKeepAudio())) return
      let found: { bytes: number } | undefined
      try {
        found = (await listAudioCopies()).find((c) => c.id === id && c.account === account)
      } catch {}
      if (shown.current === id) setState(found ? { kind: 'downloaded', bytes: found.bytes } : { kind: 'idle' })
    })()
    return () => {
      shown.current = null
    }
  }, [id, account])

  const download = useCallback(async (): Promise<AudioDownloadResult | null> => {
    if (!account) return null
    const abort = new AbortController()
    controller.current = abort
    setState({ kind: 'downloading', percent: 0 })
    const result = await downloadAudiobook(page, {
      account,
      nav,
      signal: abort.signal,
      onProgress: (percent) => shown.current === id && setState({ kind: 'downloading', percent }),
    })
    controller.current = null
    if (shown.current === id)
      setState(
        result.result === 'ok'
          ? { kind: 'downloaded', bytes: result.copy.bytes }
          : { kind: result.result === 'unavailable' ? 'unavailable' : 'idle' },
      )
    return result
  }, [id, page, nav, account])

  const cancel = useCallback(() => controller.current?.abort(), [])

  const remove = useCallback(async () => {
    await removeAudioCopy(id).catch(() => {})
    if (shown.current === id) setState({ kind: 'idle' })
  }, [id])

  return { state, download, cancel, remove }
}
