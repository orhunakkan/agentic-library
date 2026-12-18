import { privateBookHref } from '../content/book-slug.ts'
import { isUuid } from '../uuid.ts'
import type { ChapterMap } from './chapter-map.ts'

/**
 * What Ask reads for a listener, from the surest to the least: the paired ebook up to the sentence being narrated, the
 * audiobook's transcript up to the last word heard, or the ebook up to a cautious estimate.
 */
export type ListeningBasis = 'sentence' | 'transcript' | 'chapter'

/** Where a listener is: the audio chapter's position, from 1, and the time in it. */
export interface ListeningAt {
  episode: number
  ms: number
}

/**
 * Whether Ask can answer at the listener's place, as the player shows it. `conversation` is the slug the questions are
 * kept under: the paired ebook's, or the audiobook's own.
 */
export type ListeningAskState =
  | { state: 'ready'; basis: ListeningBasis; conversation: string; language: string }
  | { state: 'transcribing'; done: number; pieces: number }
  /** `paired`: there is an ebook, but none of its chapters is matched, so the place in it can't be told. */
  | { state: 'no_text'; paired: boolean }
  | { state: 'too_early' | 'signed_out' | 'unavailable' }

/** The share of a guess at what has been heard that is used, so a slow start doesn't give away what comes next. */
export const CAUTION = 0.9

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

/**
 * The ebook chapters still to be heard though they come before one already reached, as when an audiobook reads the
 * introduction last: those that an audio chapter after `episode` reads.
 */
export function readLater(map: ChapterMap, episode: number): Set<number> {
  const reached = Math.max(-1, ...map.slice(0, episode).map((chapter) => chapter ?? -1))
  return new Set(map.slice(episode).filter((chapter): chapter is number => chapter !== null && chapter < reached))
}

function audioStretch(
  audio: readonly number[],
  map: ChapterMap,
  sure: readonly boolean[],
  playing: number,
): { matched: number | null; inStretch: (i: number) => boolean } {
  const from = audio.findLastIndex((_, i) => i <= playing && sure[i])
  const matched = from < 0 ? null : (map[from] ?? null)
  /** Where the stretch ends: at a sure match further on in the ebook than anything read so far. */
  let reached = matched ?? -1
  let end = Math.max(0, from)
  while (end < audio.length) {
    const chapter = map[end] ?? -1
    if (end > from && sure[end] && chapter > reached) break
    reached = Math.max(reached, chapter)
    end++
  }
  const inStretch = (i: number) =>
    (i >= from && i < end) || (matched !== null && sure[i] === true && map[i] === matched)
  return { matched, inStretch }
}

function heardShare(
  audio: readonly number[],
  map: ChapterMap,
  inStretch: (i: number) => boolean,
  at: ListeningAt,
): number {
  const playing = at.episode - 1
  const lengths = audio.map((ms, i) => (inStretch(i) ? Math.max(0, ms) : 0))
  /** An unmatched chapter's time may be spent on the text, so it counts as time to hear, and never as text heard. */
  const heard = sum(
    lengths.map((ms, i) => {
      if (map[i] === null || i > playing) return 0
      return i < playing ? ms : Math.min(Math.max(0, at.ms), ms)
    }),
  )
  return heard > 0 ? heard / sum(lengths) : 0
}

function placeAtChar(
  sizes: readonly number[],
  first: number,
  last: number,
  chars: number,
): { chapter: number; chars: number } {
  let remaining = chars
  let chapter = first
  while (chapter < last && remaining >= (sizes[chapter] ?? 0)) remaining -= sizes[chapter++] ?? 0
  return { chapter, chars: remaining }
}

/**
 * A cautious guess at how far into the ebook's text a listener is, for a pair with only a chapter map. `audio` holds
 * the audio chapters' lengths, `textChars` the ebook chapters' characters, and `sure` which matches say what an audio
 * chapter reads (`sureMatches`), rather than what is read halfway through it.
 *
 * The last sure match up to the place begins a stretch of audio that goes on to the next one further on in the ebook,
 * with any unmatched or guessed chapters between, as those may read more of the same. The stretch reads the text from the end of what was
 * matched before it to the last chapter matched in it, and the place is the share of its time heard. So an unmatched
 * chapter on either side, or a guess, gives too little rather than too much. Null when nothing up to the place is matched.
 */
export function estimatePlace(
  audio: readonly number[],
  map: ChapterMap,
  textChars: readonly number[],
  at: ListeningAt,
  sure: readonly boolean[] = map.map((chapter) => chapter !== null),
): { chapter: number; chars: number } | null {
  const playing = at.episode - 1
  if (playing < 0 || playing >= audio.length) return null
  if (map.slice(0, at.episode).every((chapter) => chapter === null)) return null

  const { matched, inStretch } = audioStretch(audio, map, sure, playing)
  const read = map.filter((chapter, i): chapter is number => chapter !== null && inStretch(i))
  const begins = matched === null ? 0 : map.indexOf(matched)
  const before = Math.max(-1, ...map.slice(0, begins).map((chapter) => chapter ?? -1))
  const first = Math.min(before + 1, ...read)
  const last = Math.max(...read)
  /** Passed over only where the matches are sure: a guess too far on is no sign that anything before it was skipped. */
  const later = readLater(
    map.map((chapter, i) => (sure[i] ? chapter : null)),
    at.episode,
  )
  const sizes = textChars.map((chars, chapter) => (later.has(chapter) ? 0 : chars))

  const share = heardShare(audio, map, inStretch, at)
  const chars = Math.floor(share * CAUTION * sum(sizes.slice(first, last + 1)))
  return placeAtChar(sizes, first, last, chars)
}

/** A time in an audio chapter as a place names it: 4:00, or 1:04:05 past an hour. */
export function placeClock(ms: number): string {
  const total = Math.floor(ms / 1000)
  const two = (value: number) => String(value).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return hours ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`
}

const LISTEN_HREF = /^\/account\/books\/([^/?]+)\?listen=([1-9]\d{0,3})&at=(0|[1-9]\d{0,5})$/

/** Where a place in an audiobook is linked to: its page, with the audio chapter and the second to start at. */
export const listenHref = (bookId: string, { episode, ms }: ListeningAt): string =>
  `${privateBookHref(bookId)}?listen=${episode}&at=${Math.floor(ms / 1000)}`

/** Reads back a link `listenHref` made, or null. */
export function parseListenHref(href: string): { bookId: string; at: ListeningAt } | null {
  const [, bookId, episode, seconds] = LISTEN_HREF.exec(href) ?? []
  if (!bookId || !isUuid(bookId)) return null
  return { bookId, at: { episode: Number(episode), ms: Number(seconds) * 1000 } }
}
