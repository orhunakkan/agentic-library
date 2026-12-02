import { type ChangeResult, post, readAnswer } from '~/client/lib/post'
import type { SaveWordRequest, WordView } from '~/shared/vocabulary/contract'

export type VocabularyProblem = 'quota-book' | 'quota-user' | 'signed_out' | 'not_found' | 'failed'

export type VocabularyResult<T> = ChangeResult<T, VocabularyProblem>

async function send<T>(
  path: string,
  body: unknown,
  pick: (body: Record<string, unknown>) => T | undefined,
): Promise<VocabularyResult<T>> {
  try {
    const result = await readAnswer(await post(path, body), pick)
    if (result.ok) return result
    const { problem } = result
    return { ok: false, problem: problem === 'stale' ? 'failed' : problem }
  } catch {
    return { ok: false, problem: 'failed' }
  }
}

const wordOf = (body: Record<string, unknown>) =>
  body.word && typeof body.word === 'object' ? (body.word as WordView) : undefined

/** The word a save or a card answers with, and whether that word, or the card, was there already. */
function savedWordOf(body: Record<string, unknown>) {
  const word = wordOf(body)
  return word ? { word, existed: body.existed === true } : undefined
}

const wordPath = (id: string) => `/account/vocabulary/${encodeURIComponent(id)}`

export function saveWord(request: SaveWordRequest): Promise<VocabularyResult<{ word: WordView; existed: boolean }>> {
  return send('/account/vocabulary/new', request, savedWordOf)
}

export function deleteWord(id: string): Promise<VocabularyResult<true>> {
  return send(wordPath(id), { delete: true }, (b) => (b.deleted === true ? true : undefined))
}

/** Makes the word's flashcard, or answers the one it has (`existed`); the word comes back with its card's id. */
export function makeCard(id: string): Promise<VocabularyResult<{ word: WordView; existed: boolean }>> {
  return send(wordPath(id), { card: true }, savedWordOf)
}
