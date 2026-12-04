import { describe, expect, it } from 'vitest'
import { coverSourceText } from '~/client/features/book-details/CoverChooser'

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
