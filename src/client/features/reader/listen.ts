import { listEpisodes } from '~/client/features/player/position-store'
import type { AudiobookPlayer } from '~/shared/content/private-book'

/** Which episode the reader's Listen plays for a chapter, and whether from the saved place or the start. */
export interface ChapterListen {
  episodeId: string
  from: 'saved' | 'start'
}

/**
 * The episode Listen plays for the chapter at `tocHref`: where the listener last was in this audiobook, when that is
 * part way through one of the episodes read in this chapter, or else the chapter's first episode from its start. Null
 * when no episode is read in the chapter.
 */
export function episodeForChapter(
  audio: AudiobookPlayer,
  tocHref: string,
  storage: Storage | null,
): ChapterListen | null {
  const inChapter = audio.episodes.filter((e) => e.pageHref === tocHref).map((e) => e.id)
  const first = inChapter[0]
  if (first === undefined) return null
  const last = listEpisodes(storage)
    .filter((e) => e.book === audio.book.slug)
    .reduce<ReturnType<typeof listEpisodes>[number] | null>(
      (newest, e) => (!newest || e.at > newest.at ? e : newest),
      null,
    )
  if (last && last.ms !== null && inChapter.includes(last.episode)) return { episodeId: last.episode, from: 'saved' }
  return { episodeId: first, from: 'start' }
}
