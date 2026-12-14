import { useLingui } from '@lingui/react/macro'
import { AudioLines, Pause } from 'lucide-react'
import { useReducedMotionConfig } from 'motion/react'
import { type RefObject, useCallback, useEffect } from 'react'
import { rangeFor, readPage } from '~/client/features/highlights/dom-text'
import { paintSpeaking } from '~/client/features/highlights/paint'
import { usePlayerIfAny } from '~/client/features/player/player-context'
import { registerRepoSpeech, repoSpeechData, repoSpeechKey } from '~/client/features/read-aloud/repo-speech'
import type { RepoView } from '~/shared/github-repos/contract'
import type { RenderedMarkdown } from '~/shared/github-repos/md-node'
import { mdText } from '~/shared/github-repos/md-text'
import { previewRootIn } from './RepoMarks'

/** Where read aloud starts in a file's one page. */
const FILE_PAGE = { chapter: 'file', page: 1 }

/**
 * Read aloud for the Markdown file the page previews: its speech is the preview's text (`mdText`), kept in memory
 * under the file's key so read aloud finds it online or offline, read with the device's voices or the Folio voice,
 * and the sentence being read is marked on the preview. Null where the page has no player or no preview.
 */
export function useRepoListen(
  repo: RepoView,
  file: { path: string; markdown: RenderedMarkdown } | null,
  body: RefObject<HTMLDivElement | null>,
) {
  const player = usePlayerIfAny()
  const readAloud = player?.readAloud ?? null
  const key = file ? repoSpeechKey(repo.id, file.path) : null
  const supported = readAloud?.supported === true

  useEffect(() => {
    if (!file || !key) return
    registerRepoSpeech(key, repoSpeechData(repo, file.path, mdText(file.markdown), navigator.language))
  }, [repo, file, key])

  const here = key !== null && readAloud?.book?.slug === key
  const utterance = here ? (readAloud?.utterance ?? null) : null
  /** At once when the device asks for reduced motion, or on an e-ink display, as the site's MotionConfig says. */
  const reduce = useReducedMotionConfig()
  useEffect(() => {
    const root = utterance ? previewRootIn(body.current) : null
    const range = root && utterance ? rangeFor(readPage(root), utterance.start, utterance.end) : null
    paintSpeaking(range)
    if (!range) return
    const rect = range.getBoundingClientRect()
    if (rect.top < 80 || rect.bottom > window.innerHeight - 160)
      window.scrollBy({
        top: rect.top + rect.height / 2 - window.innerHeight / 2,
        behavior: reduce ? 'auto' : 'smooth',
      })
  }, [body, utterance, reduce])
  useEffect(() => () => paintSpeaking(null), [])

  const listenFrom = useCallback(
    (offset: number) => {
      if (!key) return
      document.getSelection()?.removeAllRanges()
      readAloud?.start(key, { kind: 'offset', chapter: 0, position: FILE_PAGE, offset })
    },
    [key, readAloud],
  )
  if (!supported || !readAloud || !key) return null
  const playing = here && (readAloud.status === 'playing' || readAloud.status === 'loading')
  const listen = () => {
    if (here && readAloud.status !== 'ended') {
      readAloud.setFollowing(true)
      readAloud.toggle()
      return
    }
    readAloud.start(key, { kind: 'page', chapter: 0, position: FILE_PAGE })
  }
  return { playing, listen, listenFrom }
}

export function ListenButton({ playing, onListen }: { playing: boolean; onListen: () => void }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      onClick={onListen}
      aria-pressed={playing}
      data-testid="repo-listen"
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[14px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
    >
      {playing ? <Pause className="size-3.5" aria-hidden /> : <AudioLines className="size-3.5" aria-hidden />}
      {playing ? t`Pause` : t`Listen`}
    </button>
  )
}
