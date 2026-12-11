import { describe, expect, it } from 'vitest'
import {
  coverSource,
  coverSourceText as englishSourceText,
  IMAGE_PROBLEM_TEXT,
  IMAGE_PROBLEMS,
} from '~/client/features/book-details/CoverChooser'
import type { CoverSource } from '~/shared/content/private-book'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const coverSourceText = (source: CoverSource | null) => english._(coverSource(source))

describe('coverSourceText', () => {
  it('says a cover taken from any kind of book file came from the book’s file', () => {
    for (const source of ['epub', 'zip', 'pdf', 'audio', 'fb2'] as const)
      expect(coverSourceText(source)).toBe('From the book’s file')
  })

  it('names an uploaded, looked-up or generated cover', () => {
    expect(coverSourceText('upload')).toBe('Your image')
    expect(coverSourceText('open-library')).toBe('Cover from Open Library')
    expect(coverSourceText(null)).toBe('Generated from the title')
  })
})

describe('the cover’s words in the pseudo-locale', () => {
  it('leave no English', () => {
    const pseudo = testI18n('en-XA')
    const texts = [
      ...(['epub', 'upload', 'open-library', null] as const).map((source) => pseudo._(coverSource(source))),
      ...Object.values(IMAGE_PROBLEMS).map((m) => pseudo._(m)),
    ]
    expect(untranslatedWords(texts)).toEqual([])
  })

  it('says why an image can’t be used', () => {
    expect(english._(IMAGE_PROBLEMS.unreadable)).toBe('That image couldn’t be read. Choose a JPEG, PNG or WebP image.')
    expect(english._(IMAGE_PROBLEMS.small)).toBe('That image is too small. Choose one at least 64 pixels wide.')
  })
})

describe('the English twins kept for the import page', () => {
  it('say what the messages say in English', () => {
    for (const source of ['epub', 'zip', 'pdf', 'audio', 'fb2', 'upload', 'open-library', null] as const)
      expect(englishSourceText(source)).toBe(coverSourceText(source))
    expect(IMAGE_PROBLEM_TEXT).toEqual({
      unreadable: english._(IMAGE_PROBLEMS.unreadable),
      small: english._(IMAGE_PROBLEMS.small),
    })
  })
})
