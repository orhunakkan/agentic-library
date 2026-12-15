import { describe, expect, it } from 'vitest'
import { isAudioName, pickerAccept, pickRefusal as refusalOf, routePick } from '~/client/features/import/pick'
import { webManifest } from '~/shared/pwa/manifest'
import { testI18n } from '../../../../support/client/i18n'

const file = (name: string) => new File(['x'], name)

describe('routePick', () => {
  it('sends one book file to the review', () => {
    const epub = file('book.epub')
    expect(routePick([epub])).toEqual({ kind: 'book', file: epub })
  })

  it('sends several book files to the queue, in the order chosen, whatever their kinds', () => {
    const books = [file('book.epub'), file('other.pdf'), file('notes.jpg')]
    expect(routePick(books)).toEqual({ kind: 'books', files: books })
  })

  it('sends one M4B, or any number of MP3s, to the audiobook importer', () => {
    const m4b = file('Book.M4B')
    expect(routePick([m4b])).toEqual({ kind: 'audio', files: [m4b] })
    const mp3s = [file('1.mp3'), file('2.MP3')]
    expect(routePick(mp3s)).toEqual({ kind: 'audio', files: mp3s })
    expect(routePick([file('song.flac')])).toMatchObject({ kind: 'audio' })
  })

  it('refuses several M4Bs, an M4B with MP3s, and audio with a book file', () => {
    expect(routePick([file('a.m4b'), file('b.m4b')])).toEqual({ kind: 'mixed' })
    expect(routePick([file('a.m4b'), file('b.mp3')])).toEqual({ kind: 'mixed' })
    expect(routePick([file('a.mp3'), file('b.epub')])).toEqual({ kind: 'mixed' })
    expect(routePick([])).toBeNull()
  })
})

describe('isAudioName and pickerAccept', () => {
  it('know the audio names, and accept audio only when the server takes it', () => {
    expect(isAudioName('x.aax')).toBe(true)
    expect(isAudioName('x.epub')).toBe(false)
    expect(pickerAccept(true)).toContain('.m4b,.mp3')
    expect(pickerAccept(false)).not.toContain('.mp3')
  })

  it('offers the same book files the installed app takes from the share sheet', () => {
    const shared = webManifest().share_target.params.files.flatMap((f) => f.accept)
    expect(pickerAccept(false)).toBe(
      '.epub,.pdf,.md,.markdown,.zip,.txt,.html,.htm,.xhtml,.docx,.fb2,.fb2.zip,.mobi,.azw,.azw3',
    )
    expect(pickerAccept(false)).toBe(shared.filter((accept) => accept.startsWith('.')).join(','))
  })
})

const english = testI18n('en')
/** The refusal as an English page says it, or null for none. */
const pickRefusal = (...args: Parameters<typeof refusalOf>) => {
  const refusal = refusalOf(...args)
  return refusal && english._(refusal)
}

describe('pickRefusal', () => {
  it('refuses a book or an audiobook at the book limit it is given, and names it', () => {
    expect(pickRefusal('audio', 0, 2, 'en')).toBeNull()
    expect(pickRefusal('book', 1, 2, 'en')).toBeNull()
    expect(pickRefusal('book', 2, 2, 'en')).toBe('Your library holds up to 2 books. Delete one to import another.')
    expect(pickRefusal('audio', 2, 2, 'en')).toBe('Your library holds up to 2 books. Delete one to import another.')
    expect(pickRefusal('book', 30, 25, 'en')).toBe('Your library holds up to 25 books. Delete one to import another.')
    expect(pickRefusal('mixed', 30, 2, 'en')).toBeNull()
  })

  it('refuses when the library has no room for as many books as the import makes', () => {
    expect(pickRefusal('book', 0, 2, 'en', 2)).toBeNull()
    expect(pickRefusal('book', 1, 2, 'en', 2)).toBe('Your library holds up to 2 books. Delete one to import another.')
  })

  it('refuses several books only when the library has no room for any', () => {
    expect(pickRefusal('books', 24, 25, 'en')).toBeNull()
    expect(pickRefusal('books', 25, 25, 'en')).toBe('Your library holds up to 25 books. Delete one to import another.')
  })
})
