import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import { isDone, noticeText, unsortedText } from '~/client/features/organise/organise-text'
import { ORGANISE_DONE, ORGANISE_ERRORS } from '~/shared/organise/contract'
import { testI18n } from '../../../../support/client/i18n'

const i18n = testI18n('en')
const english = (message: MessageDescriptor) => i18n._(message)

describe('noticeText', () => {
  it.each([
    ['shelved', 1, '1 added to the shelf.'],
    ['shelved', 1200, '1200 added to the shelf.'],
    ['shelved', 0, 'Nothing to add: they’re on that shelf already, or were deleted.'],
    ['tagged', 1, '1 highlight tagged.'],
    ['tagged', 2, '2 highlights tagged.'],
    ['tagged', 0, 'Nothing to tag: they have that tag already.'],
    ['tagged-full', 1, 'Tagged, but for 1 highlight that has ten tags already.'],
    ['tagged-full', 2, 'Tagged, but for 2 highlights that have ten tags already.'],
    ['dismissed', 2, '2 suggestions dismissed.'],
    ['limit-shelves', 0, 'You have 50 shelves, the most there can be. Delete one, then add these.'],
    ['limit-books', 0, 'Those don’t fit: your shelves can hold 2000 books in all. Take some off, or tick fewer.'],
  ] as const)('says %s of %i', (notice, count, text) => {
    expect(english(noticeText(notice, count, 'en'))).toBe(text)
  })

  it('has something to say for every notice, and knows what was done from what wasn’t', () => {
    for (const notice of [...ORGANISE_DONE, ...ORGANISE_ERRORS])
      expect(english(noticeText(notice, 3, 'en'))).toBeTruthy()
    expect(ORGANISE_DONE.every(isDone)).toBe(true)
    expect(ORGANISE_ERRORS.some(isDone)).toBe(false)
  })
})

describe('unsortedText', () => {
  it.each([
    ['books', 0, 'Nothing new to look at.'],
    ['books', 1, '1 book or audiobook on no shelf that your model hasn’t looked at.'],
    ['books', 2, '2 books and audiobooks on no shelf that your model hasn’t looked at.'],
    ['articles', 1, '1 article on no shelf that your model hasn’t looked at.'],
    ['articles', 1440, '1440 articles on no shelf that your model hasn’t looked at.'],
    ['highlights', 1, '1 highlight with no tag that your model hasn’t looked at.'],
    ['highlights', 2, '2 highlights with no tag that your model hasn’t looked at.'],
  ] as const)('counts the %s: %i', (scope, count, text) => {
    expect(english(unsortedText(scope, count, 'en'))).toBe(text)
  })
})
