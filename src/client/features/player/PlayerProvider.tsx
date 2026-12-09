import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useToast } from '~/client/components/Toast'
import { startedByHand, upNextFrom } from '~/client/features/listen-queue/up-next'
import { listenQueue, useListenQueue } from '~/client/features/listen-queue/use-listen-queue'
import { audioSource, followAudioCopies, prepareAudioSources } from '~/client/features/offline/audio-sources'
import { browserReadAloud } from '~/client/features/read-aloud/browser-read-aloud'
import { noticeMessage, problemMessage } from '~/client/features/read-aloud/messages'
import { noteFinished } from '~/client/features/reading-stats/finish'
import { readingTime } from '~/client/features/reading-stats/reading-time'
import { syncOutbox } from '~/client/features/sync/outbox'
import { browserStorage } from '~/client/lib/storage-keys'
import { privateBookSlug } from '~/shared/content/book-slug'
import { createLockScreen } from './media-session'
import { createPlayer, type PlayerState } from './player'
import { type PlayerApi, PlayerContext, type ReadAloudApi } from './player-context'

export { type ReadAloudApi, usePlayer, usePlayerIfAny } from './player-context'

export const PLAYER_HEIGHT = 74

export function PlayerProvider({ children, signedIn = false }: { children: ReactNode; signedIn?: boolean }) {
  const toast = useToast()
  const audioRef = useRef<HTMLAudioElement>(null)
  const speechRef = useRef<HTMLAudioElement>(null)
  const latest = useRef({ signedIn, toast })
  latest.current = { signedIn, toast }
  const [expanded, setExpanded] = useState(false)
  const [focusBookmarks, setFocusBookmarks] = useState(false)

  const [player] = useState(() =>
    createPlayer({
      storage: browserStorage(),
      queue: (item) => syncOutbox.add(item),
      signedIn,
      onBookFinished: (book) => void noteFinished(book.slug, book.title, latest.current),
      onSleepEnded: () => latest.current.toast('Sleep timer ended'),
      onNotice: (notice) => latest.current.toast(noticeMessage(notice)),
      lockScreen: (actions) => createLockScreen(navigator, actions),
      sourceOf: audioSource,
      upNext: (ended) => upNextFrom(listenQueue, browserStorage(), ended),
      onUpNext: (title) => latest.current.toast(`Up next: ${title}`),
    }),
  )
  /** Loads the reader's listening queue for the whole app, so read aloud can play on into it. */
  const queueState = useListenQueue().state
  const state: PlayerState = useSyncExternalStore(player.subscribe, player.state, player.state)

  useEffect(() => {
    if (!audioRef.current) return
    player.attach({
      audiobook: audioRef.current,
      readAloud: browserReadAloud(speechRef.current),
    })
    return () => player.detach()
  }, [player])

  useEffect(() => player.setSignedIn(signedIn), [player, signedIn])

  /**
   * Downloaded audiobooks play from the device, online too. When one is removed while it plays from there, the player
   * closes before its files' URLs are revoked.
   */
  useEffect(() => {
    void prepareAudioSources()
    return followAudioCopies((id) => {
      const { book, current } = player.state().audiobook
      const fromDevice = current !== null && audioSource(current.audioUrl) !== current.audioUrl
      if (book?.slug === privateBookSlug(id) && fromDevice) player.audiobook.close()
    })
  }, [player])

  const { now, readAloud: reading, playing } = state

  const playingBook = now.source ? now.book.slug : null
  useEffect(() => {
    readingTime.setListening(playing, playingBook)
  }, [playing, playingBook])

  /** A book read aloud starts leaves the queue, checked again once the queue has loaded. */
  const readingBook = now.source === 'read-aloud' ? now.book.slug : null
  // biome-ignore lint/correctness/useExhaustiveDependencies: queueState only says when to look at the queue again
  useEffect(() => startedByHand(listenQueue, readingBook), [readingBook, queueState])

  useEffect(() => {
    if (!reading.book && reading.problem) toast(problemMessage(reading.problem))
  }, [reading.book, reading.problem, toast])

  useEffect(() => {
    document.documentElement.style.setProperty('--player-h', now.source ? `${PLAYER_HEIGHT}px` : '0px')
    if (!now.source) setExpanded(false)
  }, [now.source])

  const readAloud = useMemo<ReadAloudApi>(
    () => ({ ...reading, ...player.readAloud, supported: state.readAloudSupported, aside: player.aside }),
    [reading, player, state.readAloudSupported],
  )

  const api = useMemo<PlayerApi>(
    () => ({
      ...state.audiobook,
      ...player.audiobook,
      now,
      toPart: player.toPart,
      playBookmark: player.playBookmark,
      expanded,
      setExpanded,
      focusBookmarks,
      setFocusBookmarks,
      readAloud,
      sleep: state.sleep,
      sleepChoice: state.sleepChoice,
      setSleep: player.setSleep,
    }),
    [state.audiobook, state.sleep, state.sleepChoice, player, now, expanded, focusBookmarks, readAloud],
  )

  return (
    <PlayerContext.Provider value={api}>
      {children}
      {/* biome-ignore lint/a11y/useMediaCaption: spoken-word recordings from LibriVox ship without caption tracks. */}
      <audio ref={audioRef} preload="metadata" data-testid="audio-element" />
      {/* biome-ignore lint/a11y/useMediaCaption: read aloud's speech; the sentence it says is marked on the page. */}
      <audio ref={speechRef} preload="auto" data-testid="speech-element" />
    </PlayerContext.Provider>
  )
}
