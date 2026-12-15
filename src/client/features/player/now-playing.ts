import type { NewAudioBookmark } from '~/client/features/bookmarks/audio-bookmark-list'
import type { Sentence } from '~/client/features/highlights/live-lists'
import type { ReadAloudState, StartAt } from '~/client/features/read-aloud/controller'
import { isMemorySpeechKey } from '~/client/features/read-aloud/memory-speech'
import { formatClock, formatDuration } from '~/client/lib/format'
import type { OverlayClip } from '~/shared/audiobooks/overlay'
import type { AudioBookmarkView } from '~/shared/bookmarks/audio'
import type { PlayerBook, PlayerEpisode } from '~/shared/content/book-page'
import { fromStored, toStored } from '~/shared/content/position'
import { MAX_PASSAGE } from '~/shared/highlights/limits'
import { codePointCount } from '~/shared/lib/code-point-count'
import type { SpeechBook } from '~/shared/read-aloud/speech-text'
import type { TransportState } from './transport'

export type NowPlaying =
  | { source: null }
  | {
      source: 'audiobook'
      book: PlayerBook
      episodes: PlayerEpisode[]
      episode: PlayerEpisode
      playing: boolean
      positionMs: number
    }
  | {
      source: 'read-aloud'
      book: SpeechBook
      engine: ReadAloudState['engine']
      chapter: ReadAloudState['chapter']
      page: ReadAloudState['page']
      utterance: ReadAloudState['utterance']
      playing: boolean
    }

export function nowPlaying(audiobook: TransportState, readAloud: ReadAloudState): NowPlaying {
  if (audiobook.book && audiobook.current) {
    const { book, episodes, current: episode, playing, positionMs } = audiobook
    return { source: 'audiobook', book, episodes, episode, playing, positionMs }
  }
  if (readAloud.book) {
    const { book, engine, chapter, page, utterance } = readAloud
    return { source: 'read-aloud', book, engine, chapter, page, utterance, playing: readAloud.status === 'playing' }
  }
  return { source: null }
}

export function momentOf(now: NowPlaying): NewAudioBookmark | null {
  if (now.source === 'read-aloud') {
    const { book, chapter, page } = now
    if (!chapter || !page) return null
    const { position } = page
    const offset = now.utterance?.start ?? 0
    return {
      request: { book: book.slug, kind: 'voice', position, offset },
      view: {
        kind: 'voice',
        opening: '',
        place: {
          chapterIndex: chapter.index,
          chapterTitle: chapter.title,
          ...toStored(position),
          pageHref: page.href,
          label: page.label,
          position: 0,
          start: offset,
        },
      },
      label: page.label,
    }
  }
  if (now.source === 'audiobook') {
    const positionMs = Math.floor(now.positionMs / 1000) * 1000
    const { id, number, title, durationMs } = now.episode
    return {
      request: { book: now.book.slug, kind: 'episode', episode: id, positionMs },
      view: { kind: 'episode', positionMs, episode: { id, number, title, durationMs } },
      label: formatClock(positionMs),
    }
  }
  return null
}

/** Whether a highlight can hold `text`: some words, and no more than a passage may be. */
const isPassage = (text: string) => text.trim() !== '' && codePointCount(text) <= MAX_PASSAGE

/**
 * The sentence read aloud is speaking, or is paused on, as a highlight of its book: none during a chapter's spoken
 * title, in a repository file or the daily review, or while an audiobook plays. `position` is only the list's draft until the server
 * answers with the saved highlight.
 */
export function sentenceOf(now: NowPlaying): Sentence | null {
  if (now.source !== 'read-aloud') return null
  const { book, chapter, page, utterance } = now
  if (!chapter || !page || !utterance || isMemorySpeechKey(book.slug)) return null
  const { start, end, text } = utterance
  if (!isPassage(text)) return null
  return {
    book: book.slug,
    position: page.position,
    start,
    end,
    text,
    place: {
      chapterIndex: chapter.index,
      chapterTitle: chapter.title,
      ...toStored(page.position),
      pageHref: page.href,
      label: page.label,
      position: page.index,
      start,
      end,
    },
  }
}

/**
 * The sentence an audiobook's clip narrates, as a highlight of `ebook`, in the page's own text; none when the clip's
 * page is gone.
 */
export function narratedSentenceOf(clip: OverlayClip, ebook: string): Sentence | null {
  const { passage, pageHref, start, end } = clip
  if (!passage || !isPassage(passage.text)) return null
  const { chapter, page, chapterIndex, chapterTitle, label, pageIndex, text } = passage
  return {
    book: ebook,
    position: fromStored(chapter, page),
    start,
    end,
    text,
    place: { chapterIndex, chapterTitle, chapter, page, pageHref, label, position: pageIndex, start, end },
  }
}

export function partsOf(
  now: NowPlaying,
  length: (ms: number) => string = formatDuration,
): { items: { value: string; label: string }[]; current: string | null } {
  if (now.source === 'read-aloud')
    return {
      items: now.book.chapterTitles.map((title, i) => ({ value: String(i), label: `${i + 1}. ${title}` })),
      current: now.chapter ? String(now.chapter.index) : null,
    }
  if (now.source === 'audiobook')
    return {
      items: now.episodes.map((e) => ({
        value: e.id,
        label: `${e.number}. ${e.title} · ${length(e.durationMs)}`,
      })),
      current: now.episode.id,
    }
  return { items: [], current: null }
}

/** The kind an audio bookmark is stored under, which keeps its older names. */
export function bookmarkKind(now: NowPlaying): 'voice' | 'episode' | null {
  if (now.source === 'read-aloud') return 'voice'
  if (now.source === 'audiobook') return 'episode'
  return null
}

export function bookmarkPlay(
  now: NowPlaying,
  bookmark: AudioBookmarkView,
):
  | { source: 'read-aloud'; book: string; at: StartAt }
  | { source: 'audiobook'; episodeId: string; positionMs: number }
  | null {
  if (bookmark.kind === 'voice' && bookmark.place && now.source === 'read-aloud') {
    const { chapterIndex, chapter, page, start } = bookmark.place
    const position = fromStored(chapter, page)
    return {
      source: 'read-aloud',
      book: now.book.slug,
      at: { kind: 'offset', chapter: chapterIndex, position, offset: start },
    }
  }
  if (bookmark.kind === 'episode' && bookmark.episode && now.source === 'audiobook')
    return { source: 'audiobook', episodeId: bookmark.episode.id, positionMs: bookmark.positionMs }
  return null
}
