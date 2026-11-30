import { describe, expect, it } from 'vitest'
import { editedLine, noteName } from '~/client/features/notes/note-dates'

const NOW = new Date('2026-11-30T12:00:00Z').getTime()

describe('noteName', () => {
  it('is the title, or the day the note was made when it has none', () => {
    expect(noteName({ title: 'Ideas', createdAt: '2026-11-20T10:00:00Z' }, 'en-GB')).toBe('Ideas')
    expect(noteName({ title: null, createdAt: '2026-11-20T10:00:00Z' }, 'en-GB')).toBe('20 November 2026')
    expect(noteName({ title: null, createdAt: '2026-11-20T10:00:00Z' }, 'en-US')).toBe('November 20, 2026')
  })
})

describe('editedLine', () => {
  it('says when the note was last edited', () => {
    expect(editedLine('2026-11-30T11:59:30Z', NOW)).toBe('Edited just now')
    expect(editedLine('2026-11-30T09:00:00Z', NOW)).toBe('Edited 3 hours ago')
    expect(editedLine('2026-09-01T09:00:00Z', NOW)).toBe('Edited on 1 September')
  })
})
