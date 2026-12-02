import { afterAll, describe, expect } from 'vitest'
import { openedPages } from '~/server/books/opened'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

describe('openedPages', () => {
  it('opens each book named once, with its title and pages, and keeps a gone book’s label with no pages', async () => {
    const ann = await testUser(getDb(), 'ann', PASSWORD_HASH)
    const bob = await testUser(getDb(), 'bob', PASSWORD_HASH)
    const mine = await readyEbook(raw, ann.id, { title: 'Mine' })
    const theirs = await readyEbook(raw, bob.id, { title: 'Theirs' })
    const books = await openedPages(getDb(), ann.id, [
      refFor('pride-and-prejudice'),
      refFor(privateBookSlug(mine)),
      refFor('pride-and-prejudice'),
      refFor('gone-book'),
      refFor(privateBookSlug(theirs)),
    ])
    expect([...books.keys()]).toEqual([
      'pride-and-prejudice',
      privateBookSlug(mine),
      'gone-book',
      privateBookSlug(theirs),
    ])
    expect(books.get('pride-and-prejudice')?.title).toBe('Pride and Prejudice')
    expect(books.get('pride-and-prejudice')?.author).toBe('Jane Austen')
    expect(books.get('pride-and-prejudice')?.pages?.[0]?.href).toBe('/read/pride-and-prejudice/chapter-1')
    expect(books.get(privateBookSlug(mine))).toMatchObject({ title: 'Mine', pages: [{ chapterTitle: 'Chapter one' }] })
    expect(books.get('gone-book')).toEqual({ title: 'A book no longer in the library', author: '', pages: null })
    expect(books.get(privateBookSlug(theirs))).toEqual({ title: '', author: '', pages: null })
  })
})
