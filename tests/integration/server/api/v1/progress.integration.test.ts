import { afterAll, beforeEach, describe, expect } from 'vitest'
import { resetApiPacing } from '~/server/api/pacing'
import { handleProgress } from '~/server/api/v1/progress'
import { refFor } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { saveBatch } from '~/server/sync/store'
import { privateBookSlug } from '~/shared/content/book-slug'
import { apiReader, get, origin, read } from '../../../../support/server/api'
import { readyAudiobook, readyEbook } from '../../../../support/server/audiobooks'
import { it, raw } from '../../../../support/server/db-test'

afterAll(async () => {
  await closeDb()
})

beforeEach(resetApiPacing)

const AT = Date.parse('2026-11-30T10:00:00Z')

describe('GET /api/v1/progress', () => {
  it('answers the reader’s places, newest first, each with its book, page label and absolute link', async () => {
    const { user, token } = await apiReader()
    const mine = await readyEbook(raw, user.id, { title: 'Mine' })
    await saveBatch(getDb(), user.id, 'Laptop', {
      reading: [
        { ref: refFor('pride-and-prejudice'), chapter: 'chapter-3', page: 2, at: AT },
        { ref: refFor(privateBookSlug(mine)), chapter: 'one', page: 1, at: AT + 60_000 },
      ],
      listening: [],
      settings: null,
    })
    expect(await read(await handleProgress(get('/api/v1/progress', { bearer: token })))).toEqual([
      200,
      {
        items: [
          {
            book: privateBookSlug(mine),
            bookTitle: 'Mine',
            label: 'Ch. 1 · p. 1',
            chapterTitle: 'Chapter one',
            url: `${origin}/read/${privateBookSlug(mine)}/one`,
            at: '2026-11-30T10:01:00.000Z',
            device: 'Laptop',
          },
          {
            book: 'pride-and-prejudice',
            bookTitle: 'Pride and Prejudice',
            label: 'Ch. 3 · p. 2',
            chapterTitle: 'Chapter 3',
            url: `${origin}/read/pride-and-prejudice/chapter-3/2`,
            at: '2026-11-30T10:00:00.000Z',
            device: 'Laptop',
          },
        ],
        next: null,
      },
    ])
  })

  it('leaves out listening places and another reader’s places', async () => {
    const { user, token } = await apiReader()
    const other = await apiReader()
    const audio = await readyAudiobook(raw, user.id)
    await saveBatch(getDb(), user.id, 'Phone', {
      reading: [],
      listening: [{ ref: refFor(privateBookSlug(audio)), kind: 'episode', episode: '1', positionMs: 1000, at: AT }],
      settings: null,
    })
    await saveBatch(getDb(), other.user.id, 'Phone', {
      reading: [{ ref: refFor('the-prophet'), chapter: null, page: 1, at: AT }],
      listening: [],
      settings: null,
    })
    expect(await read(await handleProgress(get('/api/v1/progress', { bearer: token })))).toEqual([
      200,
      { items: [], next: null },
    ])
  })

  it('takes no query', async () => {
    const { token } = await apiReader()
    expect(await read(await handleProgress(get('/api/v1/progress?limit=5', { bearer: token })))).toEqual([
      400,
      { error: 'invalid' },
    ])
  })
})
