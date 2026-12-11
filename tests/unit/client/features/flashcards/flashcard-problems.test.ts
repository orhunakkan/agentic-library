import { describe, expect, it } from 'vitest'
import { DELETE_PROBLEM, REVIEW_PROBLEM, saveProblemMessage } from '~/client/features/flashcards/flashcard-problems'
import type { FlashcardProblem } from '~/client/features/flashcards/flashcards-client'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const saveProblemText = (problem: FlashcardProblem) => english._(saveProblemMessage(problem, 'en'))

describe('saveProblemMessage', () => {
  it('says each reason a card wasn’t saved', () => {
    expect(saveProblemText('quota-book')).toBe(
      'You’ve reached 1,000 flashcards for this book. Delete some on the Flashcards page to save more.',
    )
    expect(saveProblemText('quota-user')).toBe(
      'You’ve reached 10,000 flashcards. Delete some on the Flashcards page to save more.',
    )
    expect(saveProblemText('signed_out')).toBe('Sign in again to save cards.')
    expect(saveProblemText('not_found')).toBe('Couldn’t save the card. Try again.')
    expect(saveProblemText('failed')).toBe('Couldn’t save the card. Try again.')
    expect(saveProblemText('exists')).toBe('A card with that front already exists in this book.')
  })

  it('has fixed text for a failed grade and a failed delete', () => {
    expect(english._(REVIEW_PROBLEM)).toBe('Couldn’t save that. Try again.')
    expect(english._(DELETE_PROBLEM)).toBe('Couldn’t delete the card. Try again.')
  })

  it('leaves no English in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const problems: FlashcardProblem[] = ['quota-book', 'quota-user', 'signed_out', 'exists', 'failed']
    expect(untranslatedWords(problems.map((problem) => pseudo._(saveProblemMessage(problem, 'en-XA'))))).toEqual([])
  })
})
