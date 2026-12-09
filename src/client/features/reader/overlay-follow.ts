import type { OverlayClip } from '~/shared/audiobooks/overlay'

/**
 * The clip being narrated at `positionMs` in an episode, found by binary search over that episode's clips, which come
 * in order of their start. In a gap between clips, and past the last, it is the last clip that started, so the mark
 * stays put rather than flickering off and on. Null before the episode's first clip, or for an episode with none.
 */
export function clipAt(clips: readonly OverlayClip[], episode: string, positionMs: number): OverlayClip | null {
  const own = clips.filter((clip) => clip.episode === episode)
  let low = 0
  let high = own.length - 1
  let found: OverlayClip | null = null
  while (low <= high) {
    const mid = (low + high) >> 1
    const clip = own[mid] as OverlayClip
    if (clip.fromMs <= positionMs) {
      found = clip
      low = mid + 1
    } else high = mid - 1
  }
  return found
}

/**
 * The clip to listen from at an offset on a page, for "Listen from here": the one that holds the offset, or else the
 * next one on the page, or else the page's last one before it. Null when no clip is on the page.
 */
export function clipFrom(clips: readonly OverlayClip[], pageHref: string, offset: number): OverlayClip | null {
  const onPage = clips.filter((clip) => clip.pageHref === pageHref)
  return (
    onPage.find((clip) => clip.start <= offset && offset < clip.end) ??
    onPage.find((clip) => clip.start >= offset) ??
    onPage.at(-1) ??
    null
  )
}
