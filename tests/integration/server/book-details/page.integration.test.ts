import { afterAll, describe, expect } from 'vitest'
import { pairAudiobook } from '~/server/audiobooks/pairing'
import { loadPrivateBookPage } from '~/server/book-details/page'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const newUser = (username: string) => testUser(db(), username, PASSWORD_HASH, 'member')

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
    /** Both audio chapters are read in the ebook's one chapter, "Chapter one". */
    const chapterOne = `/read/${privateBookSlug(ebookId)}/one`
    expect(audiobook?.player.episodes.map((e) => [e.id, e.startMs, e.durationMs, e.pageHref])).toEqual([
      ['1', 0, 60_000, chapterOne],
      ['2', 60_000, 90_000, chapterOne],
    ])

    const audio = await loadPrivateBookPage(db(), user.id, audiobookId)
    expect(audio?.format === 'audio' && audio.page).toMatchObject({
      ebook: { id: ebookId, title: 'Heard', author: 'Ada', href: `/account/books/${ebookId}` },
      ebookChoices: [],
    })
  })

  it('gives a paired audiobook’s page its chapter map, and an unpaired one none', async () => {
    const user = await newUser('reader')
    const audiobookId = await readyAudiobook(raw, user.id, [60_000, 90_000], ['Credits', 'Chapter 1'])
    const ebookId = await readyEbook(raw, user.id, { title: 'Heard', chapters: ['Contents', 'Chapter One'] })
    const unpaired = await loadPrivateBookPage(db(), user.id, audiobookId)
    expect(unpaired?.format === 'audio' && unpaired.page.chapterMap).toBeNull()
    await pairAudiobook(db(), user.id, audiobookId, ebookId)
    const paired = await loadPrivateBookPage(db(), user.id, audiobookId)
    expect(paired?.format === 'audio' && paired.page.chapterMap).toEqual({
      ebookHref: `/account/books/${ebookId}`,
      textChapters: [{ title: 'Contents' }, { title: 'Chapter One' }],
      map: [null, 1],
    })
    expect(paired?.format === 'audio' && paired.page.player.episodes.map((e) => e.pageHref)).toEqual([
      null,
      `/read/${privateBookSlug(ebookId)}/two`,
    ])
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

  it('says when an article was archived, and null while it is in the inbox', async () => {
    const user = await newUser('reader')
    const article = await readyEbook(raw, user.id, { articleUrl: 'https://news.test/a' })
    const inbox = await loadPrivateBookPage(db(), user.id, article)
    expect(inbox?.format === 'text' && inbox.page.article?.archivedAt).toBeNull()
    await raw`update user_books set archived_at = '2026-11-20T08:30:00Z' where id = ${article}`
    const archived = await loadPrivateBookPage(db(), user.id, article)
    expect(archived?.format === 'text' && archived.page.article?.archivedAt).toBe('2026-11-20T08:30:00.000Z')
  })
})
