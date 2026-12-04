import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { libraryStatuses } from '~/server/reading-status/read'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyAudiobook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

let users = 0
const newUser = () => testUser(db(), `library-status-${++users}`, null)

const status = (userId: number, slug: string, value: string, changedAt = 'now()') =>
  raw`
    insert into book_status (user_id, book_slug, status, changed_at)
    values (${userId}, ${slug}, ${value}, ${raw.unsafe(changedAt)})`
const reading = (userId: number, slug: string, at: string) =>
  raw`
    insert into reading_places (user_id, book_slug, chapter, page, at, device)
    values (${userId}, ${slug}, 'chapter-1', 1, ${raw.unsafe(at)}, 'Safari on Mac')`

describe('libraryStatuses', () => {
  it('is empty for a reader with no statuses and no places', async () => {
    const user = await newUser()
    expect(await libraryStatuses(db(), user.id)).toEqual({})
  })

  it('gives each book its status by slug: stored, opened since to read, or reading from a place alone', async () => {
    const user = await newUser()
    await status(user.id, 'emma', 'finished')
    await status(user.id, 'persuasion', 'did_not_finish')
    await status(user.id, 'walden', 'to_read', "now() - interval '2 days'")
    await reading(user.id, 'walden', "now() - interval '1 day'")
    await status(user.id, 'essays', 'to_read', "now() - interval '1 day'")
    await reading(user.id, 'essays', "now() - interval '2 days'")
    await reading(user.id, 'rumi', 'now()')
    await status(user.id, 'meditations', 'finished')
    await reading(user.id, 'meditations', 'now()')
    const audiobook = await readyAudiobook(raw, user.id)
    await raw`
      insert into listening_places (user_id, user_book_id, kind, chapter_index, chapter, page, start_offset, at, device)
      values (${user.id}, ${audiobook}, 'voice', 0, null, 1, 0, now(), 'Safari on Mac')`
    await raw`
      insert into listening_places (user_id, book_slug, kind, episode, position_ms, at, device)
      values (${user.id}, 'essays', 'episode', 'episode-1', 1000, now(), 'Safari on Mac'),
        (${user.id}, 'essays', 'episode', 'episode-2', 2000, now() - interval '3 days', 'Safari on Mac')`

    expect(await libraryStatuses(db(), user.id)).toEqual({
      emma: 'finished',
      persuasion: 'did_not_finish',
      walden: 'reading',
      essays: 'reading',
      rumi: 'reading',
      meditations: 'finished',
      [privateBookSlug(audiobook)]: 'reading',
    })
  })

  it('leaves out another reader’s statuses and places', async () => {
    const ada = await newUser()
    const bob = await newUser()
    await status(ada.id, 'emma', 'finished')
    await reading(ada.id, 'walden', 'now()')
    await status(bob.id, 'persuasion', 'to_read')
    expect(await libraryStatuses(db(), bob.id)).toEqual({ persuasion: 'to_read' })
  })
})
