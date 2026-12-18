import '@tanstack/react-start/server-only'
import { type AudioBookmarkView, inListeningOrder } from '~/shared/bookmarks/audio'
import { bookmarkPlace } from '~/shared/bookmarks/bookmarks'
import type { AudioBook } from '~/shared/content/schema'
import { resolve } from '~/shared/highlights/anchor'
import type { BookPage } from '~/shared/highlights/page-text'
import type { AudioBookmarkRow } from './audio-store.ts'

export function toAudioBookmarkView(
  row: AudioBookmarkRow,
  pages: readonly BookPage[],
  audio: AudioBook | null,
): AudioBookmarkView {
  const createdAt = row.createdAt.toISOString()
  if (row.kind === 'episode') {
    const episode = audio?.episodes.find((e) => e.id === row.episode)
    return {
      kind: 'episode',
      id: row.id,
      status: episode ? 'ok' : 'missing',
      positionMs: row.positionMs,
      episode: episode
        ? { id: episode.id, number: episode.number, title: episode.title, durationMs: episode.durationMs }
        : null,
      note: row.note,
      createdAt,
    }
  }
  const found = resolve(row, pages)
  const page = found.status === 'missing' ? undefined : pages[found.pageIndex]
  return {
    kind: 'voice',
    id: row.id,
    status: page && found.status !== 'missing' ? found.status : 'missing',
    opening: row.exact.replace(/\s+/g, ' ').trim(),
    place: page && found.status !== 'missing' ? { ...bookmarkPlace(page, found.pageIndex), start: found.start } : null,
    note: row.note,
    createdAt,
  }
}

export function toAudioBookmarkViews(
  rows: readonly AudioBookmarkRow[],
  pages: readonly BookPage[],
  audio: AudioBook | null,
): AudioBookmarkView[] {
  return inListeningOrder(rows.map((row) => toAudioBookmarkView(row, pages, audio)))
}
