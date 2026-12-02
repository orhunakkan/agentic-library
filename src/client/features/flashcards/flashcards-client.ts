import { type AnswerProblem, type ChangeResult, postChange } from '~/client/lib/post'
import type { PagePosition } from '~/shared/content/position'
import type { FlashcardView } from '~/shared/flashcards/contract'
import type { CardOrigin } from '~/shared/flashcards/limits'
import type { ReviewResult } from '~/shared/flashcards/schedule'

/** The problems `postChange` answers: a flashcard never goes stale. */
export type FlashcardProblem = Exclude<AnswerProblem, 'stale'>

export type FlashcardResult<T> = ChangeResult<T, FlashcardProblem>

const cardOf = (body: Record<string, unknown>) =>
  body.card && typeof body.card === 'object' ? (body.card as FlashcardView) : undefined

export interface NewCardRequest {
  book: string
  front: string
  back: string
  position: PagePosition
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
