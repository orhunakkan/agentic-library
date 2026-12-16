import { privateBookHref } from '../content/book-slug.ts'
import { isUuid } from '../uuid.ts'
import { type ChapterMap, textFor } from './chapter-map.ts'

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
  | { state: 'too_early' | 'no_text' | 'signed_out' | 'unavailable' }

/** The share of the estimated text that is used, so a slow start doesn't give away what comes next. */
const CAUTION = 0.9

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

/**
 * A cautious guess at how far into the ebook's text a listener is, for a pair with only a chapter map. `audio` holds
 * the audio chapters' lengths and `textChars` the ebook chapters' characters. The audio chapters matched to one ebook
 * chapter are taken to read everything since the ebook chapter matched before it, so text between two matches isn't
 * counted as heard too soon. Null when nothing up to the place is matched.
 */
export function estimatePlace(
  audio: readonly number[],
  map: ChapterMap,
  textChars: readonly number[],
  at: ListeningAt,
): { chapter: number; chars: number } | null {
  if (at.episode < 1 || at.episode > audio.length) return null
  let playing = at.episode
  while (playing > 0 && textFor(map, playing) === null) playing--
  const matched = textFor(map, playing)
  if (matched === null) return null

  const before = Math.max(-1, ...map.slice(0, map.indexOf(matched)).map((chapter) => chapter ?? -1))
  const first = Math.min(before + 1, matched)
  const lengths = audio.map((ms, i) => (map[i] === matched ? Math.max(0, ms) : 0))
  const inPlaying = Math.min(Math.max(0, at.ms), lengths[at.episode - 1] ?? 0)
  const heard = sum(lengths.slice(0, at.episode - 1)) + inPlaying
  const share = heard > 0 ? heard / sum(lengths) : 0

  let chars = Math.floor(share * CAUTION * sum(textChars.slice(first, matched + 1)))
  let chapter = first
  while (chapter < matched && chars >= (textChars[chapter] ?? 0)) chars -= textChars[chapter++] ?? 0
  return { chapter, chars }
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
