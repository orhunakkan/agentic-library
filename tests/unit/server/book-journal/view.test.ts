import { describe, expect, it } from 'vitest'
import { toEntryView } from '~/server/book-journal/view'
import { privateBookSlug } from '~/shared/content/book-slug'
import { privateRef } from '../../../support/server/refs'

const AT = new Date('2026-12-07T12:00:00Z')

describe('toEntryView', () => {
  it('names the book by its slug, the text as text, and the times in ISO', () => {
    const id = '6f1c0000-0000-4000-8000-000000000000'
    expect(
      toEntryView({
        id: 'e1',
        book: privateRef(id),
        day: '2026-12-01',
        body: 'Line one\nline two',
        source: 'ask',
        question: 'Who speaks?',
        createdAt: AT,
        updatedAt: AT,
      }),
    ).toEqual({
      id: 'e1',
      book: privateBookSlug(id),
      day: '2026-12-01',
      text: 'Line one\nline two',
      source: 'ask',
      question: 'Who speaks?',
      createdAt: '2026-12-07T12:00:00.000Z',
      updatedAt: '2026-12-07T12:00:00.000Z',
    })
  })
})
