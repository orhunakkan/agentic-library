import { type AnswerProblem, type ChangeResult, post, postChange, readChange } from '~/client/lib/post'
import type { PagePosition } from '~/shared/content/position'
import type { FlashcardView } from '~/shared/flashcards/contract'
import type { CardOrigin } from '~/shared/flashcards/limits'
import type { ReviewResult } from '~/shared/flashcards/schedule'

/**
 * The problems `postChange` answers, as a flashcard never goes stale, and `exists`: an edited front that another card
 * in the book already has.
 */
export type FlashcardProblem = Exclude<AnswerProblem, 'stale'> | 'exists'

export type FlashcardResult<T> = ChangeResult<T, FlashcardProblem>

const cardOf = (body: Record<string, unknown>) =>
  body.card && typeof body.card === 'object' ? (body.card as FlashcardView) : undefined

export interface NewCardRequest {
  book: string
  front: string
  back: string
  /** Left out only for a card written by hand on the Flashcards page, which belongs to no page. */
  position?: PagePosition
  origin: CardOrigin
}

export function saveCard(request: NewCardRequest): Promise<FlashcardResult<{ card: FlashcardView; existed: boolean }>> {
  return postChange('/account/flashcards/new', request, (b) => {
    const card = cardOf(b)
    return card ? { card, existed: b.existed === true } : undefined
  })
}

export function reviewCard(id: string, review: ReviewResult): Promise<FlashcardResult<FlashcardView>> {
  return postChange(`/account/flashcards/${encodeURIComponent(id)}`, { review }, cardOf)
}

export function deleteCard(id: string): Promise<FlashcardResult<true>> {
  return postChange(`/account/flashcards/${encodeURIComponent(id)}`, { delete: true }, (b) =>
    b.deleted === true ? true : undefined,
  )
}

const EDIT_PROBLEMS = ['exists', 'not_found', 'signed_out', 'invalid'] as const

export async function editCard(
  id: string,
  text: { front: string; back: string },
): Promise<FlashcardResult<FlashcardView>> {
  try {
    const response = await post(`/account/flashcards/${encodeURIComponent(id)}`, { edit: text })
    return await readChange(response, cardOf, EDIT_PROBLEMS)
  } catch {
    return { ok: false, problem: 'failed' }
  }
}
