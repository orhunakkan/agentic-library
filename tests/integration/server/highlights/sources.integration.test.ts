import { afterAll, describe, expect } from 'vitest'
import { slugOf } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { exportSources } from '~/server/highlights/sources'
import { startImport } from '~/server/user-books'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `sources-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

async function bookOf(userId: number, title: string): Promise<{ id: string; slug: string }> {
  const start = await startImport(
    db(),
    userId,
    { title, author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 1 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start')
  return { id: start.id, slug: slugOf(privateRef(start.id)) }
}

const book = (slug: string, title: string, author = 'Ada') => ({ slug, title, author })

describe('exportSources', () => {
  it('names a private book’s publisher, year and article address, and nothing more for a catalogue book', async () => {
    const user = await newUser()
    const notes = await bookOf(user.id, 'Notes')
    const article = await bookOf(user.id, 'On Reading')
    await raw`update user_books set publisher = 'Penguin', published_year = 1999 where id = ${notes.id}`
    await raw`update user_books set article_url = 'https://example.com/a' where id = ${article.id}`

    const sources = await exportSources(db(), user.id, [
      book(notes.slug, 'Notes'),
      book(article.slug, 'On Reading'),
      book('pride-and-prejudice', 'Pride and Prejudice', 'Jane Austen'),
    ])
    expect(Object.fromEntries(sources)).toEqual({
      [notes.slug]: { kind: 'book', title: 'Notes', author: 'Ada', publisher: 'Penguin', year: 1999, url: null },
      [article.slug]: {
        kind: 'article',
        title: 'On Reading',
        author: 'Ada',
        publisher: null,
        year: null,
        url: 'https://example.com/a',
      },
      'pride-and-prejudice': {
        kind: 'book',
        title: 'Pride and Prejudice',
        author: 'Jane Austen',
        publisher: null,
        year: null,
        url: null,
      },
    })
  })

  it('cites an emailed newsletter as an article without its mid: address, which is no page to visit', async () => {
    const user = await newUser()
    const newsletter = await bookOf(user.id, 'Issue 42')
    await raw`update user_books set article_url = 'mid:issue-42@weekly.example' where id = ${newsletter.id}`
    const sources = await exportSources(db(), user.id, [book(newsletter.slug, 'Issue 42')])
    expect(sources.get(newsletter.slug)).toMatchObject({ kind: 'article', url: null })
  })

  it('never reads another reader’s book, and answers no sources for no books', async () => {
    const owner = await newUser()
    const theirs = await bookOf(owner.id, 'Theirs')
    await raw`update user_books set publisher = 'Secret Press', published_year = 2001 where id = ${theirs.id}`
    const reader = await newUser()

    const sources = await exportSources(db(), reader.id, [book(theirs.slug, 'Theirs')])
    expect(sources.get(theirs.slug)).toMatchObject({ publisher: null, year: null, url: null })
    expect(await exportSources(db(), reader.id, [])).toEqual(new Map())
  })
})
