import { describe, expect, it } from 'vitest'
import { editedWhen, noteName } from '~/client/features/notes/note-dates'

const NOW = new Date('2026-11-30T12:00:00Z').getTime()

describe('noteName', () => {
  it('is the title, or the day the note was made when it has none', () => {
    expect(noteName({ title: 'Ideas', createdAt: '2026-11-20T10:00:00Z' }, 'en-GB')).toBe('Ideas')
    expect(noteName({ title: null, createdAt: '2026-11-20T10:00:00Z' }, 'en-GB')).toBe('20 November 2026')
    expect(noteName({ title: null, createdAt: '2026-11-20T10:00:00Z' }, 'en-US')).toBe('November 20, 2026')
  })
})

describe('editedWhen', () => {
  it('says when the note was last edited', () => {
    expect(editedWhen('2026-11-30T11:59:30Z', NOW, 'en-GB')).toEqual({ kind: 'now' })
    expect(editedWhen('2026-11-30T11:55:00Z', NOW, 'en-GB')).toEqual({ kind: 'ago', text: '5 minutes ago' })
    expect(editedWhen('2026-11-30T09:00:00Z', NOW, 'en-GB')).toEqual({ kind: 'ago', text: '3 hours ago' })
    expect(editedWhen('2026-11-28T12:00:00Z', NOW, 'en-GB')).toEqual({ kind: 'ago', text: '2 days ago' })
    expect(editedWhen('2026-09-01T09:00:00Z', NOW, 'en-GB')).toEqual({ kind: 'on', text: '1 September' })
    expect(editedWhen('2025-09-01T09:00:00Z', NOW, 'en-GB')).toEqual({ kind: 'on', text: '1 September 2025' })
  })

  it('writes the time in the locale it is given', () => {
    expect(editedWhen('2026-11-28T12:00:00Z', NOW, 'de')).toEqual({ kind: 'ago', text: 'vorgestern' })
    expect(editedWhen('2026-09-01T09:00:00Z', NOW, 'de')).toEqual({ kind: 'on', text: '1. September' })
  })
})
