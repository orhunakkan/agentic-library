import '@tanstack/react-start/server-only'
import {
  type AudioWindow,
  chapterHolding,
  type OverlayClip,
  type OverlayState,
} from '../../shared/audiobooks/overlay.ts'
import { parseBookSlug, privateBookSlug } from '../../shared/content/book-slug.ts'
import { chapterPageHref } from '../../shared/content/navigation.ts'
import { isInt } from '../../shared/lib/json-shape.ts'
import { signedInRead } from '../signed-in.ts'
import { pairedAudiobook } from './pairing.ts'

const MAX_CHAPTER = 999

interface StoredClip {
  fileN: number
  startMs: number
  endMs: number
  page: number
  start: number
  end: number
}

/**
 * The read-along clips found in one chapter of the reader's ebook, through the audiobook paired with it, in reading
 * order. Each is timed within the audio chapter whose window holds its start, as the player's episodes count. 'none'
 * when the ebook has no paired audiobook with clips, or isn't the reader's.
 */
export function overlayClipsState(request: Request, ebookSlug: string, chapter: number): Promise<OverlayState> {
  return signedInRead(request, 'read-along clips', async ({ session, db }): Promise<OverlayState> => {
    const parsed = parseBookSlug(ebookSlug)
    if (parsed?.kind !== 'private' || !isInt(chapter, 0, MAX_CHAPTER)) return { state: 'none' }
    const ebookId = parsed.id
    const audiobook = await pairedAudiobook(db, session.userId, ebookId)
    if (!audiobook) return { state: 'none' }
    const [windows, stored, slugs, any] = await Promise.all([
      db<AudioWindow[]>`
        select position, file_n as "fileN", start_ms as "startMs", duration_ms as "durationMs"
        from user_book_audio_chapters where book_id = ${audiobook.id}`,
      db<StoredClip[]>`
        select file_n as "fileN", start_ms as "startMs", end_ms as "endMs", page, start_offset as start,
          end_offset as "end"
        from user_book_overlay_clips where book_id = ${audiobook.id} and ebook_chapter = ${chapter}
        order by seq`,
      db<{ slug: string }[]>`select slug from user_book_chapters where book_id = ${ebookId} and position = ${chapter}`,
      db`select 1 from user_book_overlay_clips where book_id = ${audiobook.id} limit 1`,
    ])
    if (!any.length) return { state: 'none' }
    const slug = slugs[0]?.slug
    const clips: OverlayClip[] = []
    for (const clip of slug ? stored : []) {
      const window = chapterHolding(windows, clip.fileN, clip.startMs)
      if (!window) continue
      clips.push({
        episode: String(window.position),
        fromMs: clip.startMs - window.startMs,
        toMs: Math.min(clip.endMs, window.startMs + window.durationMs) - window.startMs,
        pageHref: chapterPageHref(privateBookSlug(ebookId), slug as string, clip.page),
        start: clip.start,
        end: clip.end,
      })
    }
    return { state: 'ready', clips }
  })
}
