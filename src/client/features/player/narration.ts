import { useEffect, useState } from 'react'
import { clipAt } from '~/client/features/reader/overlay-follow'
import { useOnline } from '~/client/lib/use-online'
import { getOverlayClips } from '~/server/account-functions'
import type { OverlayClip, OverlayState } from '~/shared/audiobooks/overlay'
import { readerParams } from '~/shared/content/position'
import { usePlayer } from './player-context'

/**
 * The read-along clips of the episodes played since the page loaded, by ebook and episode, so the reader and the
 * player share one request. Pairing books and matching them again are form posts, which load the page afresh.
 */
const asked = new Map<string, Promise<OverlayState>>()
/** The ebooks the server said have no clips. */
const without = new Set<string>()

/** Forgets every clip and answer, as a fresh page would. */
export function forgetNarration(): void {
  asked.clear()
  without.clear()
}

/**
 * The clips one episode narrates of the ebook paired with its audiobook, asked for once. Once an ebook has none, it
 * asks no more for that ebook; a request that failed is made again the next time.
 */
export function narratedClips(ebook: string, episode: string): Promise<OverlayState> {
  if (without.has(ebook)) return Promise.resolve({ state: 'none' })
  const key = `${ebook}|${episode}`
  const known = asked.get(key)
  if (known) return known
  const answer = load(ebook, episode).then((state) => {
    if (state.state === 'none') without.add(ebook)
    if (state.state !== 'ready') asked.delete(key)
    return state
  })
  asked.set(key, answer)
  return answer
}

async function load(ebook: string, episode: string): Promise<OverlayState> {
  try {
    return await getOverlayClips({ data: { book: ebook, episode } })
  } catch {
    return { state: 'unavailable' }
  }
}

/** The ebook an episode is read in: the book its page is in, unless that is the audiobook's own. */
export function narratedEbook(pageHref: string | null, audiobook: string): string | null {
  const book = pageHref === null ? undefined : readerParams(pageHref)?.book
  return book === undefined || book === audiobook ? null : book
}

/**
 * The clip being narrated at `positionMs`. Unlike the reader's mark, which stays on the last sentence, it is null once
 * that sentence ends: what is heard then may be a sentence the ebook doesn't have.
 */
export function clipNow(clips: readonly OverlayClip[], episode: string, positionMs: number): OverlayClip | null {
  const clip = clipAt(clips, episode, positionMs)
  return clip && positionMs < clip.toMs ? clip : null
}

/** The ebook whose sentences the audiobook playing narrates, and the one it is at; null between two. */
export interface Narration {
  ebook: string
  clip: OverlayClip | null
}

/** Null unless an audiobook is playing from the pair of an ebook that has clips. */
export function useNarration(): Narration | null {
  const { now } = usePlayer()
  const audiobook = now.source === 'audiobook' ? now : null
  const episode = audiobook?.episode.id ?? null
  const ebook = audiobook && narratedEbook(audiobook.episode.pageHref, audiobook.book.slug)
  const [loaded, setLoaded] = useState<{ ebook: string; episode: string; clips: OverlayClip[] } | null>(null)
  const online = useOnline()
  // biome-ignore lint/correctness/useExhaustiveDependencies: clips that failed to load are asked for again once the connection is back
  useEffect(() => {
    if (ebook === null || episode === null) return
    let wanted = true
    void narratedClips(ebook, episode).then((state) => {
      if (wanted && state.state === 'ready') setLoaded({ ebook, episode, clips: state.clips })
    })
    return () => {
      wanted = false
    }
  }, [ebook, episode, online])
  if (!audiobook || loaded === null || loaded.ebook !== ebook) return null
  /** While the next episode's clips load, the ebook is known to have some, so only the clip is missing. */
  const clip = loaded.episode === episode ? clipNow(loaded.clips, loaded.episode, audiobook.positionMs) : null
  return { ebook: loaded.ebook, clip }
}
