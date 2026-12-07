import { describe, expect, it } from 'vitest'
import { EXPORT_FORMATS, exportFileName } from '~/shared/notes/export'

describe('EXPORT_FORMATS', () => {
  it('lists PDF, PNG and SVG', () => {
    expect(EXPORT_FORMATS).toEqual(['pdf', 'png', 'svg'])
  })
})

describe('exportFileName', () => {
  it('names the file for the note, with the format’s extension', () => {
    expect(exportFileName('Lecture 4', 'pdf')).toBe('Lecture 4.pdf')
  })

  it('adds the page number when there is one', () => {
    expect(exportFileName('Lecture 4', 'png', 2)).toBe('Lecture 4 - page 2.png')
    expect(exportFileName('Lecture 4', 'svg', 12)).toBe('Lecture 4 - page 12.svg')
  })

  it('names a note named by its date for its date', () => {
    expect(exportFileName('7 December 2026', 'pdf')).toBe('7 December 2026.pdf')
  })

  it('replaces characters a file name can’t hold with a dash', () => {
    expect(exportFileName('a/b\\c:d*e?f"g<h>i|j', 'pdf')).toBe('a-b-c-d-e-f-g-h-i-j.pdf')
    expect(exportFileName('tab\there\u0000end', 'svg')).toBe('tab-here-end.svg')
  })

  it('takes out the controls that reorder text, so a name can’t pass for another extension', () => {
    expect(exportFileName('photo\u202egnp.exe', 'pdf')).toBe('photognp.exe.pdf')
    expect(exportFileName('\u2067شکل\u2069 \u200f1', 'png', 2)).toBe('شکل 1 - page 2.png')
  })

  it('keeps the joiners that build an emoji', () => {
    expect(exportFileName('Family 👨‍👩‍👧', 'svg')).toBe('Family 👨‍👩‍👧.svg')
  })

  it('collapses runs of spaces and trims the ends', () => {
    expect(exportFileName('  Week   3   notes ', 'pdf')).toBe('Week 3 notes.pdf')
  })

  it('keeps letters from any script', () => {
    expect(exportFileName('Ödev 3, 笔记', 'png', 1)).toBe('Ödev 3, 笔记 - page 1.png')
  })

  it('names a note with nothing usable “note”', () => {
    expect(exportFileName('', 'pdf')).toBe('note.pdf')
    expect(exportFileName('   ', 'png', 3)).toBe('note - page 3.png')
    expect(exportFileName('///', 'svg')).toBe('note.svg')
    expect(exportFileName('..', 'pdf')).toBe('note.pdf')
  })

  it('takes leading dots and dashes off, so the file isn’t hidden', () => {
    expect(exportFileName('.hidden', 'pdf')).toBe('hidden.pdf')
    expect(exportFileName('?? why', 'pdf')).toBe('why.pdf')
  })

  it('cuts a long name to 80 characters, without splitting a character', () => {
    const long = `${'a'.repeat(79)}😀😀`
    const name = exportFileName(long, 'pdf')
    expect(name).toBe(`${'a'.repeat(79)}😀.pdf`)
    expect(name.isWellFormed()).toBe(true)
    expect(exportFileName(`${'b'.repeat(79)} c`, 'pdf')).toBe(`${'b'.repeat(79)}.pdf`)
  })
})
