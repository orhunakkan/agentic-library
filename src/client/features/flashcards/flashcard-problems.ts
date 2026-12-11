import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { MAX_CARDS_PER_BOOK, MAX_CARDS_PER_USER } from '~/shared/flashcards/limits'
import { formatNumber } from '~/shared/i18n/intl-format'
import type { FlashcardProblem } from './flashcards-client'

/** Why a card wasn't saved, with the caps written as a page in `locale` writes numbers. */
export function saveProblemMessage(problem: FlashcardProblem, locale: string): MessageDescriptor {
  switch (problem) {
    case 'quota-book': {
      const max = formatNumber(locale, MAX_CARDS_PER_BOOK)
      return msg`You’ve reached ${max} flashcards for this book. Delete some on the Flashcards page to save more.`
    }
    case 'quota-user': {
      const max = formatNumber(locale, MAX_CARDS_PER_USER)
      return msg`You’ve reached ${max} flashcards. Delete some on the Flashcards page to save more.`
    }
    case 'signed_out':
      return msg`Sign in again to save cards.`
    case 'exists':
      return msg`A card with that front already exists in this book.`
    default:
      return msg`Couldn’t save the card. Try again.`
  }
}

export const REVIEW_PROBLEM = msg`Couldn’t save that. Try again.`

export const DELETE_PROBLEM = msg`Couldn’t delete the card. Try again.`
