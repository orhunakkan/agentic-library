import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { DEFAULT_COLOR } from '~/shared/highlights/colors'
import { type HighlightList, type NewHighlight, PROBLEM_MESSAGES } from './highlight-list'
import * as client from './highlights-client'

/**
 * The reader's open highlight lists, by book, so the player can add the sentence it is reading to the one the reader
 * shows without importing the reader. It imports the plain highlights client, not the server functions, so component
 * trees that reach the player need no other mock.
 */

/** A sentence to keep as a highlight of `book`. */
export type Sentence = NewHighlight & { book: string }

/** `shown`: added to the reader's open list. `sent`: posted on its own. `duplicate`: already highlighted. */
export type SentenceOutcome = 'shown' | 'sent' | 'duplicate'

export interface SentenceDeps {
  create: typeof client.createHighlight
  newId: () => string
}

const browserDeps: SentenceDeps = {
  create: client.createHighlight,
  newId: () => crypto.randomUUID(),
}

export const ALREADY_HIGHLIGHTED = msg`This sentence is already highlighted.`

const TOAST_CHARACTERS = 50

const lists = new Map<string, HighlightList>()
const listeners = new Set<() => void>()
/**
 * The sentences kept in this session, through the reader's list or posted on their own, so a second press doesn't
 * make a second highlight when the reader opens or closes between the two.
 */
const sent = new Set<string>()

const changed = () => {
  for (const listener of listeners) listener()
}

/** Makes `list` the one the player adds `book`'s sentences to, until the returned function unregisters it. */
export function registerList(book: string, list: HighlightList): () => void {
  lists.set(book, list)
  changed()
  return () => {
    if (lists.get(book) !== list) return
    lists.delete(book)
    changed()
  }
}

export function hasList(book: string): boolean {
  return lists.has(book)
}

/** Calls `listener` whenever a list is registered or unregistered, as `useSyncExternalStore` subscribes. */
export function subscribeLists(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Keeps `sentence` as a highlight. With the reader's list for the book open, it is added there in the list's colour
 * and style, shown on the page at once, and queued offline as the list does; the list says why a refused one was refused.
 * Without it, it is posted as a yellow fill, and `toast` says why a refused post was refused.
 */
export function highlightSentence(
  sentence: Sentence,
  toast: (message: MessageDescriptor) => void,
  deps: SentenceDeps = browserDeps,
): SentenceOutcome {
  const { book, position, start, end, text, place } = sentence
  const key = `${book}|${JSON.stringify(position)}|${start}-${end}`
  const list = lists.get(book)
  if (list) {
    const { state, items } = list.getSnapshot()
    const kept = items.some(
      (item) => item.place?.pageHref === place.pageHref && item.place.start === start && item.place.end === end,
    )
    /** A loaded list knows what is kept, a highlight deleted in the reader included; one still loading doesn't. */
    if (kept || (state !== 'ready' && sent.has(key))) return 'duplicate'
    sent.add(key)
    void list.createSaving(sentence).saved.then((id) => {
      if (id === null) sent.delete(key)
    })
    return 'shown'
  }
  if (sent.has(key)) return 'duplicate'
  sent.add(key)
  void deps.create({ id: deps.newId(), book, position, start, end, text, color: DEFAULT_COLOR }).then((result) => {
    if (result.ok) return
    sent.delete(key)
    toast(PROBLEM_MESSAGES[result.problem])
  })
  return 'sent'
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** What the player says when it kept `text`: its first words, on one line, never cutting a flag or emoji in two. */
export function highlightedText(text: string): MessageDescriptor {
  const characters = Array.from(graphemes.segment(text.replace(/\s+/g, ' ').trim()), (part) => part.segment)
  const start = characters.slice(0, TOAST_CHARACTERS).join('').trimEnd()
  const shown = characters.length > TOAST_CHARACTERS ? `${start}…` : start
  return msg`Highlighted: “${shown}”`
}
