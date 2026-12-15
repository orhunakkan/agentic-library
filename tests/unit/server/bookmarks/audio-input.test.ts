import { describe, expect, it } from 'vitest'
import { parseAudioBookmarkChange, parseAudioBookmarkCreate } from '~/server/bookmarks/audio-input.ts'
import { privateBookSlug } from '~/shared/content/book-slug'
import { MAX_NOTE } from '~/shared/highlights/limits'

const BOOK_ID = '6f1c2a4e-0000-4000-8000-000000000000'
const VOICE = { book: 'pride-and-prejudice', kind: 'voice', position: { chapter: 'chapter-6', page: 2 }, offset: 120 }
const EPISODE = { book: 'the-prophet', kind: 'episode', episode: 'ep_1', positionMs: 15_000 }

describe('parseAudioBookmarkCreate', () => {
  it('accepts a read-aloud moment on a chapter page, a printed page and a private book', () => {
    expect(parseAudioBookmarkCreate(VOICE)).toEqual(VOICE)
    expect(
      parseAudioBookmarkCreate({ ...VOICE, book: 'confessions-of-al-ghazzali', position: { printedPage: 39 } }),
    ).toEqual({ book: 'confessions-of-al-ghazzali', kind: 'voice', position: { printedPage: 39 }, offset: 120 })
    expect(parseAudioBookmarkCreate({ ...VOICE, book: privateBookSlug(BOOK_ID), offset: 0 })).toMatchObject({
      book: privateBookSlug(BOOK_ID),
      offset: 0,
    })
  })

  it('accepts an audiobook moment', () => {
    expect(parseAudioBookmarkCreate(EPISODE)).toEqual(EPISODE)
    expect(parseAudioBookmarkCreate({ ...EPISODE, positionMs: 0 })).toMatchObject({ positionMs: 0 })
    expect(parseAudioBookmarkCreate({ ...EPISODE, positionMs: 86_400_000 })).toMatchObject({ positionMs: 86_400_000 })
  })

  it('refuses an unknown kind, the other kind’s fields and an unknown field', () => {
    expect(parseAudioBookmarkCreate({ ...VOICE, kind: 'chapter' })).toBeNull()
    expect(parseAudioBookmarkCreate({ book: VOICE.book, position: VOICE.position, offset: 1 })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...VOICE, episode: 'ep_1' })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...VOICE, positionMs: 5 })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...EPISODE, offset: 5 })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...EPISODE, position: VOICE.position })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...VOICE, text: 'It is a truth' })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...EPISODE, title: 'The Coming of the Ship' })).toBeNull()
  })

  it('refuses a bad slug, a bad position and missing fields', () => {
    expect(parseAudioBookmarkCreate({ ...VOICE, book: 'Not A Slug' })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...EPISODE, book: '../etc' })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...VOICE, position: { chapter: 'chapter-6', page: 0 } })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...VOICE, position: { printedPage: 1.5 } })).toBeNull()
    expect(parseAudioBookmarkCreate({ book: VOICE.book, kind: 'voice', offset: 1 })).toBeNull()
    expect(parseAudioBookmarkCreate({ book: EPISODE.book, kind: 'episode', episode: 'ep_1' })).toBeNull()
  })

  it('refuses an offset or a time that isn’t a whole number in range, and an empty or long episode', () => {
    for (const offset of [-1, 1.5, 100_001, '12', null, Number.NaN])
      expect(parseAudioBookmarkCreate({ ...VOICE, offset }), String(offset)).toBeNull()
    expect(parseAudioBookmarkCreate({ ...VOICE, offset: 100_000 })).toMatchObject({ offset: 100_000 })
    for (const positionMs of [-1, 0.5, 86_400_001, '15000', null])
      expect(parseAudioBookmarkCreate({ ...EPISODE, positionMs }), String(positionMs)).toBeNull()
    expect(parseAudioBookmarkCreate({ ...EPISODE, episode: '' })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...EPISODE, episode: 'e'.repeat(201) })).toBeNull()
    expect(parseAudioBookmarkCreate({ ...EPISODE, episode: 7 })).toBeNull()
  })

  it('refuses anything that isn’t an object', () => {
    expect(parseAudioBookmarkCreate(null)).toBeNull()
    expect(parseAudioBookmarkCreate([VOICE])).toBeNull()
    expect(parseAudioBookmarkCreate('the-prophet')).toBeNull()
  })
})

describe('parseAudioBookmarkChange', () => {
  it('takes a delete, with nothing else', () => {
    expect(parseAudioBookmarkChange({ intent: 'delete' })).toEqual({ intent: 'delete' })
    expect(parseAudioBookmarkChange({ intent: 'update' })).toBeNull()
    expect(parseAudioBookmarkChange({ intent: 'delete', id: 'x' })).toBeNull()
    expect(parseAudioBookmarkChange({ intent: 'delete', note: 'x' })).toBeNull()
    expect(parseAudioBookmarkChange({})).toBeNull()
    expect(parseAudioBookmarkChange(null)).toBeNull()
  })

  it('takes a note, trimmed, and reads an empty one as none', () => {
    const note = (value: unknown) => parseAudioBookmarkChange({ intent: 'note', note: value })
    expect(note('  Why she left.\nAsk Sam. ')).toEqual({ intent: 'note', note: 'Why she left.\nAsk Sam.' })
    expect(note(null)).toEqual({ intent: 'note', note: null })
    expect(note('')).toEqual({ intent: 'note', note: null })
    expect(note(' \n ')).toEqual({ intent: 'note', note: null })
  })

  it('counts a note’s characters as a reader does, up to MAX_NOTE', () => {
    const longest = '😀'.repeat(MAX_NOTE)
    expect(parseAudioBookmarkChange({ intent: 'note', note: longest })).toEqual({ intent: 'note', note: longest })
    expect(parseAudioBookmarkChange({ intent: 'note', note: `${longest}!` })).toBeNull()
  })

  it('refuses malformed text, a note that isn’t text, a missing note and an unknown field', () => {
    expect(parseAudioBookmarkChange({ intent: 'note', note: 'half a pair \ud83d' })).toBeNull()
    expect(parseAudioBookmarkChange({ intent: 'note', note: 7 })).toBeNull()
    expect(parseAudioBookmarkChange({ intent: 'note' })).toBeNull()
    expect(parseAudioBookmarkChange({ intent: 'note', note: 'x', color: 'blue' })).toBeNull()
  })
})
