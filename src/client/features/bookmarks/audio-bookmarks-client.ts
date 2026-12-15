import { postChange } from '~/client/lib/post'
import type { AudioBookmarkView } from '~/shared/bookmarks/audio'
import type { PagePosition } from '~/shared/content/position'
import { type BookmarkResult, createdOf, deletedOf } from './bookmarks-client'

export type AudioBookmarkRequest =
  | { book: string; kind: 'voice'; position: PagePosition; offset: number }
  | { book: string; kind: 'episode'; episode: string; positionMs: number }

export function createAudioBookmark(
  request: AudioBookmarkRequest,
): Promise<BookmarkResult<{ bookmark: AudioBookmarkView; created: boolean }>> {
  return postChange('/account/bookmarks/audio/new', request, createdOf<AudioBookmarkView>)
}

const bookmarkOf = (body: Record<string, unknown>) =>
  body.bookmark && typeof body.bookmark === 'object' ? (body.bookmark as AudioBookmarkView) : undefined

/** Sets the bookmark's note, or clears it with null. */
export function setAudioBookmarkNote(id: string, note: string | null): Promise<BookmarkResult<AudioBookmarkView>> {
  return postChange(`/account/bookmarks/audio/${encodeURIComponent(id)}`, { intent: 'note', note }, bookmarkOf)
}

export function deleteAudioBookmark(id: string): Promise<BookmarkResult<true>> {
  return postChange(`/account/bookmarks/audio/${encodeURIComponent(id)}`, { intent: 'delete' }, deletedOf)
}
