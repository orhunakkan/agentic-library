import { describe, expect, it } from 'vitest'
import { NOTES_QUERY_MAX, notesListInput, parseNotesSearch } from '~/shared/notes/search'

describe('parseNotesSearch', () => {
  it('keeps the words, trimmed', () => {
    expect(parseNotesSearch({ q: '  supply curve ' })).toEqual({ q: 'supply curve' })
  })

  it('cuts the words to 120 characters', () => {
    expect(NOTES_QUERY_MAX).toBe(120)
    expect(parseNotesSearch({ q: `${'a'.repeat(119)} b` })).toEqual({ q: 'a'.repeat(119) })
  })

  it('reads a number or boolean the router parsed as text', () => {
    expect(parseNotesSearch({ q: 1984 })).toEqual({ q: '1984' })
    expect(parseNotesSearch({ q: true })).toEqual({ q: 'true' })
  })

  it('drops no words, blank words and anything else', () => {
    expect(parseNotesSearch({})).toEqual({})
    expect(parseNotesSearch({ q: '   ' })).toEqual({})
    expect(parseNotesSearch({ q: ['a'] })).toEqual({})
    expect(parseNotesSearch({ q: 'x', other: 'y' })).toEqual({ q: 'x' })
  })
})

describe('notesListInput', () => {
  it('reads the list loader’s input as sent over RPC', () => {
    expect(notesListInput({ q: ' demand ' })).toEqual({ q: 'demand' })
    expect(notesListInput({ q: null })).toEqual({ q: null })
    expect(notesListInput(undefined)).toEqual({ q: null })
    expect(notesListInput({ q: 'x'.repeat(200) })).toEqual({ q: 'x'.repeat(120) })
  })
})
