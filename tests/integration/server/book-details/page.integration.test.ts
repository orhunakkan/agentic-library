import { afterAll, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../support/server/db-test'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { pairAudiobook } from '~/server/audiobooks/pairing'
import { loadPrivateBookPage } from '~/server/book-details/page'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const newUser = (username: string) => testUser(db(), username, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')

describe('loadPrivateBookPage', () => {
  it('builds an unpaired ebook’s page with no audiobook, and an unpaired audiobook’s with ranked choices', async () => {
    const user = await newUser('reader')
    const audiobookId = await readyAudiobook(raw, user.id)
    const other = await readyEbook(raw, user.id, { title: 'Apple' })
    const same = await readyEbook(raw, user.id, { title: 'Heard: A Novel' })
    const text = await loadPrivateBookPage(db(), user.id, same)
    expect(text).toMatchObject({ format: 'text', page: { id: same, title: 'Heard: A Novel', audiobook: null } })
    const audio = await loadPrivateBookPage(db(), user.id, audiobookId)
    expect(audio).toMatchObject({ format: 'audio', page: { id: audiobookId, ebook: null } })
    expect(audio?.format === 'audio' && audio.page.ebookChoices).toEqual([
      { id: same, title: 'Heard: A Novel', author: 'Ada', suggested: true },
      { id: other, title: 'Apple', author: 'Ada', suggested: false },
    ])
  })

  it('shows the pair on both pages, with the audiobook’s chapters and cover on the ebook’s', async () => {
    const user = await newUser('reader')
    const audiobookId = await readyAudiobook(raw, user.id, [60_000, 90_000])
    await raw`
      insert into user_book_covers (book_id, media_type, bytes, width, height, source, sha256)
      values (${audiobookId}, 'image/png', ${Buffer.from('cover')}, 600, 900, 'audio', ${'c'.repeat(64)})`
    const ebookId = await readyEbook(raw, user.id, { title: 'Heard' })
    await readyEbook(raw, user.id, { title: 'Spare' })
    expect(await pairAudiobook(db(), user.id, audiobookId, ebookId)).toBe('ok')

    const text = await loadPrivateBookPage(db(), user.id, ebookId)
    const audiobook = text?.format === 'text' ? text.page.audiobook : undefined
    expect(audiobook).toMatchObject({ id: audiobookId, title: 'Heard', href: `/account/books/${audiobookId}` })
    expect(audiobook?.player.book).toMatchObject({
      slug: privateBookSlug(audiobookId),
      image: { src: `/account/books/${audiobookId}/cover?v=cccccccc`, width: 600, height: 900 },
    })
    expect(audiobook?.player.episodes.map((e) => [e.id, e.startMs, e.durationMs, e.pageHref])).toEqual([
      ['1', 0, 60_000, null],
      ['2', 60_000, 90_000, null],
    ])

    const audio = await loadPrivateBookPage(db(), user.id, audiobookId)
    expect(audio?.format === 'audio' && audio.page).toMatchObject({
      ebook: { id: ebookId, title: 'Heard', author: 'Ada', href: `/account/books/${ebookId}` },
      ebookChoices: [],
    })
  })

  it('gives an article no audiobook, and nothing for someone else’s book or no book', async () => {
    const user = await newUser('reader')
    const article = await readyEbook(raw, user.id, { articleUrl: 'https://news.test/a' })
    const audiobookId = await readyAudiobook(raw, user.id)
    await raw`update user_books set ebook_id = ${article} where id = ${audiobookId}`
    const page = await loadPrivateBookPage(db(), user.id, article)
    expect(page?.format === 'text' && page.page.audiobook).toBeNull()
    const stranger = await newUser('stranger')
    expect(await loadPrivateBookPage(db(), stranger.id, audiobookId)).toBeNull()
    expect(await loadPrivateBookPage(db(), stranger.id, article)).toBeNull()
    expect(await loadPrivateBookPage(db(), user.id, crypto.randomUUID())).toBeNull()
  })
})
