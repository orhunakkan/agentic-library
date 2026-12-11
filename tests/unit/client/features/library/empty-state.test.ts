import { describe, expect, it } from 'vitest'
import { emptyLibrary, libraryHeading, SIGNED_OUT_EMPTY } from '~/client/features/library/empty-state'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

describe('emptyLibrary', () => {
  it('shows a signed-out visitor who is only browsing the sign-up panel', () => {
    expect(emptyLibrary({ browsing: true, removedAny: false, signedIn: false })).toBe('signed-out')
  })

  it('tells a signed-in reader with nothing removed that the library is empty', () => {
    expect(emptyLibrary({ browsing: true, removedAny: false, signedIn: true })).toBe('empty')
  })

  it('tells a signed-in reader who removed books that they removed every one', () => {
    expect(emptyLibrary({ browsing: true, removedAny: true, signedIn: true })).toBe('removed')
  })

  it.each([
    { removedAny: false, signedIn: false },
    { removedAny: true, signedIn: false },
    { removedAny: false, signedIn: true },
    { removedAny: true, signedIn: true },
  ])('says no results while searching or filtering, whoever is looking (%o)', (viewer) => {
    expect(emptyLibrary({ browsing: false, ...viewer })).toBe('no-results')
  })

  it('shows a signed-out visitor the sign-up panel even if removals were passed', () => {
    expect(emptyLibrary({ browsing: true, removedAny: true, signedIn: false })).toBe('signed-out')
  })
})

describe('SIGNED_OUT_EMPTY', () => {
  it('says what an account is for, and where to make one or sign in', () => {
    const { title, body, createAccount, signIn } = SIGNED_OUT_EMPTY
    expect([title, body, createAccount.label, signIn.label].map((m) => english._(m))).toEqual([
      'Bring your own books.',
      'Create a free account to import EPUB, PDF and Markdown books and save articles.',
      'Create account',
      'Sign in',
    ])
    expect([createAccount.href, signIn.href, signIn.next]).toEqual(['/signup', '/login', '/library'])
    expect(untranslatedWords([title, body, createAccount.label, signIn.label].map((m) => pseudo._(m)))).toEqual([])
  })
})

const heading = (library: Parameters<typeof libraryHeading>[0]) => {
  const { showsStats, description } = libraryHeading(library, 'en')
  return { showsStats, description: english._(description) }
}

describe('libraryHeading', () => {
  it('shows the counts and names the count while the catalogue has books', () => {
    expect(heading({ stats: { books: 6 }, removed: [] })).toEqual({
      showsStats: true,
      description: '6 books to read and listen to.',
    })
  })

  it('hides the counts and names none when the catalogue is empty', () => {
    expect(heading({ stats: { books: 0 }, removed: [] })).toEqual({
      showsStats: false,
      description: 'Your books, to read and listen to.',
    })
  })

  it('writes a thousand books or more without grouping, as it did before translation', () => {
    expect(heading({ stats: { books: 1200 }, removed: [] }).description).toBe('1200 books to read and listen to.')
  })

  it('keeps the counts for a reader who removed every catalogue book', () => {
    expect(heading({ stats: { books: 0 }, removed: [{ slug: 'rumi' }] })).toEqual({
      showsStats: true,
      description: '0 books to read and listen to.',
    })
  })
})

describe('libraryHeading in the pseudo-locale', () => {
  it('leaves no English', () => {
    const texts = [0, 1, 6].map((books) =>
      pseudo._(libraryHeading({ stats: { books }, removed: [] }, 'en-XA').description),
    )
    expect(untranslatedWords(texts)).toEqual([])
  })
})
