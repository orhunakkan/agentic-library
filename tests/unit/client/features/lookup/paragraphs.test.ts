import { describe, expect, it } from 'vitest'
import { pairParagraphs } from '~/client/features/lookup/paragraphs'

describe('pairParagraphs', () => {
  it('pairs each original paragraph with its translation when the counts match', () => {
    expect(pairParagraphs('Un.\n\nDeux.\n\nTrois.', 'One.\n\nTwo.\n\nThree.')).toEqual([
      { original: 'Un.', translation: 'One.' },
      { original: 'Deux.', translation: 'Two.' },
      { original: 'Trois.', translation: 'Three.' },
    ])
  })

  it('splits on any line break, ignoring blank lines and the spaces around each paragraph', () => {
    expect(pairParagraphs('  Un.\nDeux.  \n \n\n', 'One.\n\n\nTwo.')).toEqual([
      { original: 'Un.', translation: 'One.' },
      { original: 'Deux.', translation: 'Two.' },
    ])
    expect(pairParagraphs('Un.\r\nDeux.', 'One.\r\n\r\nTwo.')).toEqual([
      { original: 'Un.', translation: 'One.' },
      { original: 'Deux.', translation: 'Two.' },
    ])
  })

  it('answers null when the counts differ, and for a single paragraph', () => {
    expect(pairParagraphs('Un.\n\nDeux.\n\nTrois.', 'One.\n\nTwo and three.')).toBeNull()
    expect(pairParagraphs('Un.', 'One.')).toBeNull()
    expect(pairParagraphs('', '')).toBeNull()
  })
})
