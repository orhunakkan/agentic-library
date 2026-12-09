import { describe, expect, it } from 'vitest'
import { activeMainItem, isCollectionActive, isPrivateBookPath, shellFor } from '~/client/components/nav-state'
import { privateBookSlug } from '~/shared/content/book-slug'

describe('shellFor', () => {
  it('gives the home page its own frame, and only the home page', () => {
    expect(shellFor('/')).toBe('home')
    expect(shellFor('')).toBe('home')
    for (const path of ['/index', '/home', '//', '/library', '/?']) expect(shellFor(path), path).not.toBe('home')
  })

  it('gives every reader page the reader frame, private books included', () => {
    expect(shellFor('/read/pride-and-prejudice/chapter-1')).toBe('reader')
    expect(shellFor(`/read/${privateBookSlug('00000000-0000-4000-8000-000000000000')}/opening/2`)).toBe('reader')
    expect(shellFor('/reader')).toBe('app')
  })

  it('gives the library, account, sign-in and unknown pages the app frame', () => {
    for (const path of [
      '/library',
      '/library/jane-austen/pride-and-prejudice',
      '/account',
      '/account/highlights',
      '/account/flashcards',
      '/login',
      '/no-such-page',
    ])
      expect(shellFor(path), path).toBe('app')
  })
})

describe('activeMainItem', () => {
  it('marks Library on the unfiltered library and on series and book pages', () => {
    expect(activeMainItem('/library', undefined)).toBe('library')
    expect(activeMainItem('/library/jane-austen', undefined)).toBe('library')
    expect(activeMainItem('/library/jane-austen/pride-and-prejudice', undefined)).toBe('library')
  })

  it('marks Listen for the audio filter, and nothing for a collection filter', () => {
    expect(activeMainItem('/library', 'audio')).toBe('listen')
    expect(activeMainItem('/library', 'classics')).toBeNull()
  })

  it('marks Stats on /account/stats', () => {
    expect(activeMainItem('/account/stats', undefined)).toBe('stats')
    expect(activeMainItem('/account/stats/', undefined)).toBe('stats')
  })

  it('marks Articles on /account/articles', () => {
    expect(activeMainItem('/account/articles', undefined)).toBe('articles')
    expect(activeMainItem('/account/articles/', undefined)).toBe('articles')
  })

  it('marks Feed on /account/feed, but not on its endpoints', () => {
    expect(activeMainItem('/account/feed', undefined)).toBe('feed')
    expect(activeMainItem('/account/feed/', undefined)).toBe('feed')
    expect(activeMainItem('/account/feed/follow', undefined)).toBeNull()
  })

  it('marks My books on /account/books and below', () => {
    expect(activeMainItem('/account/books', undefined)).toBe('my-books')
    expect(activeMainItem('/account/books/123', undefined)).toBe('my-books')
    expect(activeMainItem('/account', undefined)).toBeNull()
    expect(activeMainItem('/account/api-keys', undefined)).toBeNull()
  })

  it('marks Notes on the list, a new note and a stored one', () => {
    expect(activeMainItem('/account/notes', undefined)).toBe('notes')
    expect(activeMainItem('/account/notes/', undefined)).toBe('notes')
    expect(activeMainItem('/account/notes/new', undefined)).toBe('notes')
    expect(activeMainItem('/account/notes/6f1c0000-0000-4000-8000-0000000000aa', undefined)).toBe('notes')
    expect(activeMainItem('/account/notesbook', undefined)).toBeNull()
  })

  it('marks Journal on the Journal page, with or without a book, and nowhere else', () => {
    expect(activeMainItem('/account/journal', undefined)).toBe('journal')
    expect(activeMainItem('/account/journal/', undefined)).toBe('journal')
    expect(activeMainItem('/account/journal/entries', undefined)).toBe('journal')
    expect(activeMainItem('/account/journals', undefined)).toBeNull()
  })

  it('marks Highlights on /account/highlights, with or without a book', () => {
    expect(activeMainItem('/account/highlights', undefined)).toBe('highlights')
    expect(activeMainItem('/account/highlights/', undefined)).toBe('highlights')
    expect(activeMainItem('/account/highlights/export/pride-and-prejudice', undefined)).toBeNull()
  })

  it('marks Repositories on the list and in the viewer', () => {
    expect(activeMainItem('/account/repos', undefined)).toBe('repos')
    expect(activeMainItem('/account/repos/0b6f1c4e-0000-4000-8000-000000000000', undefined)).toBe('repos')
  })

  it('marks no sidebar item on /account/flashcards: Flashcards is in the account nav and menu only', () => {
    expect(activeMainItem('/account/flashcards', undefined)).toBeNull()
    expect(activeMainItem('/account/flashcards/', undefined)).toBeNull()
  })

  it('marks nothing in the reader or on sign-in', () => {
    expect(activeMainItem('/read/pride-and-prejudice/chapter-1', undefined)).toBeNull()
    expect(activeMainItem('/login', undefined)).toBeNull()
  })
})

describe('isCollectionActive', () => {
  const classics = { slug: 'classics', href: '/library?filter=classics' }
  const paged = { slug: 'inner-path', href: '/library/inner-path' }

  it('follows the library filter', () => {
    expect(isCollectionActive(classics, '/library', 'classics')).toBe(true)
    expect(isCollectionActive(classics, '/library', 'audio')).toBe(false)
    expect(isCollectionActive(classics, '/library', undefined)).toBe(false)
  })

  it('matches a collection whose link is its own page', () => {
    expect(isCollectionActive(paged, '/library/inner-path', undefined)).toBe(true)
    expect(isCollectionActive(paged, '/library/inner-path/confessions', undefined)).toBe(false)
    expect(isCollectionActive(classics, '/library/poetry-of-the-spirit', undefined)).toBe(false)
  })
})

describe('isPrivateBookPath', () => {
  const id = '0b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d'

  it('finds a private book’s reader pages and its details page', () => {
    expect(isPrivateBookPath(`/read/${privateBookSlug(id)}/chapter-1`)).toBe(true)
    expect(isPrivateBookPath(`/read/${privateBookSlug(id)}/chapter-1/3`)).toBe(true)
    expect(isPrivateBookPath(`/account/books/${id}`)).toBe(true)
    expect(isPrivateBookPath(`/account/books/${id}/`)).toBe(true)
  })

  it('leaves catalogue books, the books list and a book’s other routes alone', () => {
    expect(isPrivateBookPath('/read/essays/history')).toBe(false)
    expect(isPrivateBookPath('/library/emerson/essays')).toBe(false)
    expect(isPrivateBookPath('/account/books')).toBe(false)
    expect(isPrivateBookPath(`/account/books/${id}/cover`)).toBe(false)
  })
})
