import { type AnswerProblem, type ChangeResult, postChange } from '~/client/lib/post'
import type { SaveWordRequest, WordView } from '~/shared/vocabulary/contract'

/** The problems `postChange` answers: a saved word never goes stale. */
export type VocabularyProblem = Exclude<AnswerProblem, 'stale'>

export type VocabularyResult<T> = ChangeResult<T, VocabularyProblem>

const wordOf = (body: Record<string, unknown>) =>
  body.word && typeof body.word === 'object' ? (body.word as WordView) : undefined

/** The word a save or a card answers with, and whether that word, or the card, was there already. */
function savedWordOf(body: Record<string, unknown>) {
  const word = wordOf(body)
  return word ? { word, existed: body.existed === true } : undefined
}

const wordPath = (id: string) => `/account/vocabulary/${encodeURIComponent(id)}`

export function saveWord(request: SaveWordRequest): Promise<VocabularyResult<{ word: WordView; existed: boolean }>> {
  return postChange('/account/vocabulary/new', request, savedWordOf)
}

export function deleteWord(id: string): Promise<VocabularyResult<true>> {
  return postChange(wordPath(id), { delete: true }, (b) => (b.deleted === true ? true : undefined))
}

/** Makes the word's flashcard, or answers the one it has (`existed`); the word comes back with its card's id. */
export function makeCard(id: string): Promise<VocabularyResult<{ word: WordView; existed: boolean }>> {
  return postChange(wordPath(id), { card: true }, savedWordOf)
}
