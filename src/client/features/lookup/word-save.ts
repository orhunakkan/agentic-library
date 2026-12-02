import type { VocabularyResult } from '~/client/features/vocabulary/vocabulary-client'
import type { PagePosition } from '~/shared/content/position'
import type { WordAnswer } from '~/shared/lookup/contract'
import type { SaveWordRequest } from '~/shared/vocabulary/contract'
import { type Loaded, type LookupTarget, wordToSave } from './lookup-answers'
import type { WordProblem } from './lookup-client'

export type SavedState = 'saved' | 'removing' | 'removed'

/** Saving the open card's word: one save per card opened, whatever the reader looks up in it next. */
export type WordSave =
  | { target: LookupTarget; state: 'saving' | 'failed' }
  | { target: LookupTarget; state: SavedState; id: string }

/** A save that reached the reader's words, with the word's id. */
export type Saved = Extract<WordSave, { id: string }>

export interface OpenCard {
  book: string
  target: LookupTarget | null
  /** The page the card was opened on. */
  position: PagePosition | null
  /** Whether the reader saves the words they look up, as far as this tab knows. */
  saveWords: boolean
  /** The Dictionary answer for the term the card opened on. */
  answer: Loaded<WordAnswer, WordProblem> | null
}

/**
 * The word the open card should save now: once its own term's Dictionary answer is found, while saving is on, and
 * only if this card hasn't saved already. Null otherwise.
 */
export function saveDue(save: WordSave | null, card: OpenCard): { target: LookupTarget; word: SaveWordRequest } | null {
  const { target, position, answer } = card
  if (!target || !position || !card.saveWords || save?.target === target) return null
  if (answer?.status !== 'done' || !answer.ok) return null
  const word = wordToSave(card.book, answer.value, target, position)
  return word && { target, word }
}

/** The save once the server answered: saved with the word's id, or failed. A save for an earlier card is ignored. */
export function saveAnswered(
  current: WordSave | null,
  target: LookupTarget,
  result: VocabularyResult<{ word: { id: string } }>,
): WordSave | null {
  if (current?.target !== target) return current
  return result.ok ? { target, state: 'saved', id: result.value.word.id } : { target, state: 'failed' }
}

/** The save to show under the open card's answer: only one that reached the reader's words, and only for this card. */
export const savedFor = (save: WordSave | null, target: LookupTarget | null): Saved | null =>
  save && save.target === target && 'id' in save ? save : null

/** The saved word moved to `state`, unless the card has moved on to another save. */
export const withState = (current: WordSave | null, saved: Saved, state: SavedState): WordSave | null =>
  current?.target === saved.target ? { ...saved, state } : current

/** Whether deleting the word left it gone: deleted now, or not there any more. */
export const isRemoved = (result: VocabularyResult<true>) => result.ok || result.problem === 'not_found'
