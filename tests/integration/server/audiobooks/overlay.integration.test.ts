import { afterAll, describe, expect } from 'vitest'
import { addClips, handleOverlay, matchOverlay } from '~/server/audiobooks/overlay'
import { placeClips } from '~/server/audiobooks/overlay-place'
import { overlayClipsState } from '~/server/audiobooks/overlay-read'
import { chapterMap, pairAudiobook, rematch, unpairAudiobook } from '~/server/audiobooks/pairing'
import { openTextBook } from '~/server/books/book'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { deleteBook } from '~/server/user-books'
import { CLIP_BATCH, MAX_OVERLAY_CLIPS, type OverlayClipInput } from '~/shared/audiobooks/overlay'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { sessionCookie, testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()
const origin = getConfig().appOrigin

let accounts = 0
async function signedIn() {
  const user = await testUser(db(), `narrated${++accounts}`, null, 'member')
  return { userId: user.id, cookie: await sessionCookie(db(), user.id) }
}

const SENTENCES = [
  ['The harbour was quiet.', 'Boats slept on the water.'],
  ['Morning came late.', 'The lantern still burned.'],
]

/**
 * An audiobook of two files, each one ten-second chapter, as a narrated EPUB's makes, and an ebook of a contents
 * page, the two narrated chapters (the first over two pages) and an afterword.
 */
async function narrated(userId: number) {
  const audiobookId = await readyAudiobook(raw, userId, [10_000], ['Chapter 1'])
  await raw`
    insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
    values (${audiobookId}, 2, 'audio/mpeg', 1000, 1000, 10000)`
  await raw`
    insert into user_book_audio_chapters (book_id, position, title, file_n, start_ms, duration_ms)
    values (${audiobookId}, 2, 'Chapter 2', 2, 0, 10000)`
  const ebookId = await readyEbook(raw, userId, {
    title: 'Narrated',
    chapters: ['Contents', 'Chapter One', 'Chapter Two', 'Afterword'],
    pages: [
      ['<p>Chapter One. Chapter Two.</p>'],
      [`<h2>Chapter One</h2><p>${SENTENCES[0]?.[0]}</p>`, `<p>${SENTENCES[0]?.[1]}</p>`],
      [`<h2>Chapter Two</h2><p>${SENTENCES[1]?.join(' ')}</p>`],
      ['<p>Not narrated.</p>'],
    ],
  })
  return { audiobookId, ebookId }
}

const CLIPS: OverlayClipInput[] = [
  { text: 'The harbour was quiet.', file: 1, beginMs: 0, endMs: 2000 },
  { text: 'Boats slept on the water.', file: 1, beginMs: 2000, endMs: 4000 },
  { text: 'A sentence the ebook doesn’t have.', file: 1, beginMs: 4000, endMs: 6000 },
  { text: 'Morning came late.', file: 2, beginMs: 0, endMs: 3000 },
  { text: 'The lantern still burned.', file: 2, beginMs: 3000, endMs: 5000 },
]

const places = async (audiobookId: string) =>
  raw<{ seq: number; ebook_chapter: number | null; page: number | null; start_offset: number | null }[]>`
    select seq, ebook_chapter, page, start_offset from user_book_overlay_clips where book_id = ${audiobookId}
    order by seq`

const clipCount = async (audiobookId: string) =>
  Number((await raw`select count(*)::int as n from user_book_overlay_clips where book_id = ${audiobookId}`)[0]?.n)

describe('adding clips', () => {
  it('stores them in batches, numbered on from the last, and matching places them on the ebook’s pages', async () => {
    const { userId } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    expect(await addClips(db(), userId, audiobookId, 0, CLIPS.slice(0, 3))).toBe('ok')
    expect(await addClips(db(), userId, audiobookId, 3, CLIPS.slice(3))).toBe('ok')
    expect(await clipCount(audiobookId)).toBe(5)

    expect(await matchOverlay(db(), userId, audiobookId, ebookId)).toEqual({ matched: 4, total: 5 })
    expect(await places(audiobookId)).toEqual([
      { seq: 0, ebook_chapter: 1, page: 1, start_offset: 11 },
      { seq: 1, ebook_chapter: 1, page: 2, start_offset: 0 },
      { seq: 2, ebook_chapter: null, page: null, start_offset: null },
      { seq: 3, ebook_chapter: 2, page: 1, start_offset: 11 },
      { seq: 4, ebook_chapter: 2, page: 1, start_offset: 30 },
    ])
    expect((await chapterMap(db(), userId, audiobookId))?.map).toEqual([1, 2])
  })

  it('refuses a gap or a repeat in the numbering, a file the audiobook hasn’t, and a bad clip', async () => {
    const { userId } = await signedIn()
    const { audiobookId } = await narrated(userId)
    expect(await addClips(db(), userId, audiobookId, 1, CLIPS.slice(0, 1))).toBe('invalid')
    expect(await addClips(db(), userId, audiobookId, 0, CLIPS.slice(0, 2))).toBe('ok')
    expect(await addClips(db(), userId, audiobookId, 0, CLIPS.slice(0, 1))).toBe('invalid')
    expect(await addClips(db(), userId, audiobookId, 3, CLIPS.slice(0, 1))).toBe('invalid')
    const clip = CLIPS[0] as OverlayClipInput
    expect(await addClips(db(), userId, audiobookId, 2, [{ ...clip, file: 3 }])).toBe('invalid')
    expect(await clipCount(audiobookId)).toBe(2)
  })

  it('refuses another reader’s audiobook, an ebook, and an audiobook still uploading', async () => {
    const { userId } = await signedIn()
    const other = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    expect(await addClips(db(), other.userId, audiobookId, 0, CLIPS)).toBe('missing')
    expect(await addClips(db(), userId, ebookId, 0, CLIPS)).toBe('missing')
    await raw`update user_books set status = 'uploading' where id = ${audiobookId}`
    expect(await addClips(db(), userId, audiobookId, 0, CLIPS)).toBe('missing')
  })

  it('keeps an audiobook within MAX_OVERLAY_CLIPS', async () => {
    const { userId } = await signedIn()
    const { audiobookId } = await narrated(userId)
    await raw`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text)
      select ${audiobookId}, n, 1, n, n + 1, 'Words.' from generate_series(0, ${MAX_OVERLAY_CLIPS - 2}) as n`
    expect(await addClips(db(), userId, audiobookId, MAX_OVERLAY_CLIPS - 1, CLIPS.slice(0, 2))).toBe('quota')
    expect(await addClips(db(), userId, audiobookId, MAX_OVERLAY_CLIPS - 1, CLIPS.slice(0, 1))).toBe('ok')
  })
})

describe('matching', () => {
  it('pairs the two books when they aren’t paired yet, and refuses an ebook that isn’t the reader’s', async () => {
    const { userId } = await signedIn()
    const other = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    const theirs = await readyEbook(raw, other.userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    expect(await matchOverlay(db(), userId, audiobookId, theirs)).toBe('not_ebook')
    expect(await matchOverlay(db(), other.userId, audiobookId, theirs)).toBe('missing')
    expect(await matchOverlay(db(), userId, audiobookId, ebookId)).toEqual({ matched: 4, total: 5 })
    expect((await chapterMap(db(), userId, audiobookId))?.ebookId).toBe(ebookId)
  })

  it('places the clips again when the audiobook is paired with another ebook, or matched again', async () => {
    const { userId } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await matchOverlay(db(), userId, audiobookId, ebookId)
    const second = await readyEbook(raw, userId, {
      chapters: ['Only'],
      pages: [['<p>Morning came late. The lantern still burned.</p>']],
    })
    expect(await pairAudiobook(db(), userId, audiobookId, second)).toBe('ok')
    expect((await places(audiobookId)).map((p) => p.ebook_chapter)).toEqual([null, null, null, 0, 0])
    expect((await chapterMap(db(), userId, audiobookId))?.map).toEqual([null, 0])

    await raw`update user_book_overlay_clips set ebook_chapter = null, page = null, start_offset = null,
      end_offset = null where book_id = ${audiobookId}`
    expect(await rematch(db(), userId, audiobookId)).toBe('ok')
    expect((await places(audiobookId)).map((p) => p.start_offset)).toEqual([null, null, null, 0, 19])
  })

  it('leaves an audiobook without clips to the title match, as before', async () => {
    const { userId } = await signedIn()
    const audiobookId = await readyAudiobook(raw, userId, [60_000, 60_000], ['Chapter 1', 'Chapter 2'])
    const ebookId = await readyEbook(raw, userId, { chapters: ['Chapter 1', 'Chapter 2'] })
    expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
    expect((await chapterMap(db(), userId, audiobookId))?.map).toEqual([0, 1])
  })
})

describe('placeClips', () => {
  const pair = (audiobookId: string, ebookId: string) =>
    raw`update user_books set ebook_id = ${ebookId} where id = ${audiobookId}`

  it('answers null for an audiobook without clips, and finds none in an ebook that can’t be opened', async () => {
    const { userId } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    await pair(audiobookId, ebookId)
    expect(await placeClips(db(), userId, audiobookId, ebookId)).toBeNull()
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    expect(await placeClips(db(), userId, audiobookId, ebookId)).toEqual({ matched: 4, total: 5, map: [1, 2] })
    await raw`update user_books set status = 'uploading' where id = ${ebookId}`
    expect(await placeClips(db(), userId, audiobookId, ebookId)).toEqual({ matched: 0, total: 5, map: [null, null] })
    expect((await places(audiobookId)).every((p) => p.ebook_chapter === null)).toBe(true)
  })

  it('places nothing for an ebook the audiobook is no longer paired with, as when a later pairing won', async () => {
    const { userId } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await placeClips(db(), userId, audiobookId, ebookId)
    expect((await places(audiobookId)).every((p) => p.ebook_chapter === null)).toBe(true)
  })
})

describe('the chapter map of a narrated audiobook', () => {
  it('keeps the title match when none of the clips is found, as in another edition', async () => {
    const { userId } = await signedIn()
    const { audiobookId } = await narrated(userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    const other = await readyEbook(raw, userId, {
      chapters: ['Chapter 1', 'Chapter 2'],
      pages: [['<p>Different words.</p>'], ['<p>Other words again.</p>']],
    })
    expect(await matchOverlay(db(), userId, audiobookId, other)).toEqual({ matched: 0, total: 5 })
    expect((await chapterMap(db(), userId, audiobookId))?.map).toEqual([0, 1])
  })
})

describe('reading the clips through the pair', () => {
  const request = (cookie: string | null) => new Request(origin, { headers: cookie ? { cookie } : {} })

  it('answers the matched clips of one ebook chapter, timed within their audio chapter, with their pages', async () => {
    const { userId, cookie } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await matchOverlay(db(), userId, audiobookId, ebookId)
    const slug = privateBookSlug(ebookId)
    expect(await overlayClipsState(request(cookie), slug, { chapter: 1 })).toEqual({
      state: 'ready',
      clips: [
        { episode: '1', fromMs: 0, toMs: 2000, pageHref: `/read/${slug}/two`, start: 11, end: 33 },
        { episode: '1', fromMs: 2000, toMs: 4000, pageHref: `/read/${slug}/two/2`, start: 0, end: 25 },
      ],
    })
    expect((await overlayClipsState(request(cookie), slug, { chapter: 2 })).state).toBe('ready')
    expect(await overlayClipsState(request(cookie), slug, { chapter: 3 })).toEqual({ state: 'ready', clips: [] })
  })

  it('times a clip from the start of its audio chapter, when a file holds several', async () => {
    const { userId, cookie } = await signedIn()
    const audiobookId = await readyAudiobook(raw, userId, [5000, 5000], ['Chapter 1', 'Chapter 2'])
    const ebookId = await readyEbook(raw, userId, { chapters: ['One'], pages: [['<p>Late in the file.</p>']] })
    await addClips(db(), userId, audiobookId, 0, [{ text: 'Late in the file.', file: 1, beginMs: 6500, endMs: 7000 }])
    await matchOverlay(db(), userId, audiobookId, ebookId)
    const state = await overlayClipsState(request(cookie), privateBookSlug(ebookId), { chapter: 0 })
    expect(state).toMatchObject({ state: 'ready', clips: [{ episode: '2', fromMs: 1500, toMs: 2000 }] })
  })

  it('answers none without a pair, after unpairing, for another reader, and for a catalogue book', async () => {
    const { userId, cookie } = await signedIn()
    const other = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    const slug = privateBookSlug(ebookId)
    expect(await overlayClipsState(request(cookie), slug, { chapter: 1 })).toEqual({ state: 'none' })
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await matchOverlay(db(), userId, audiobookId, ebookId)
    expect(await overlayClipsState(request(other.cookie), slug, { chapter: 1 })).toEqual({ state: 'none' })
    expect(await overlayClipsState(request(cookie), 'pride-and-prejudice', { chapter: 1 })).toEqual({ state: 'none' })
    expect(await unpairAudiobook(db(), userId, audiobookId)).toBe(true)
    expect(await clipCount(audiobookId)).toBe(5)
    expect(await overlayClipsState(request(cookie), slug, { chapter: 1 })).toEqual({ state: 'none' })
  })

  it('answers an audio chapter’s clips across every ebook chapter it reads, for one file narrating several', async () => {
    const { userId, cookie } = await signedIn()
    const audiobookId = await readyAudiobook(raw, userId, [20_000], ['The whole book'])
    const ebookId = await readyEbook(raw, userId, {
      chapters: ['One', 'Two'],
      pages: [['<p>The first chapter.</p>'], ['<p>The second chapter.</p>']],
    })
    await addClips(db(), userId, audiobookId, 0, [
      { text: 'The first chapter.', file: 1, beginMs: 0, endMs: 2000 },
      { text: 'The second chapter.', file: 1, beginMs: 12_000, endMs: 14_000 },
    ])
    await matchOverlay(db(), userId, audiobookId, ebookId)
    const slug = privateBookSlug(ebookId)
    expect(await overlayClipsState(request(cookie), slug, { episode: '1' })).toEqual({
      state: 'ready',
      clips: [
        {
          ...{ episode: '1', fromMs: 0, toMs: 2000, pageHref: `/read/${slug}/one`, start: 0, end: 18 },
          passage: {
            ...{ chapter: 'one', page: 1, chapterIndex: 0, chapterTitle: 'One', label: 'Ch. 1 · p. 1', pageIndex: 0 },
            text: 'The first chapter.',
          },
        },
        {
          ...{ episode: '1', fromMs: 12_000, toMs: 14_000, pageHref: `/read/${slug}/two`, start: 0, end: 19 },
          passage: {
            ...{ chapter: 'two', page: 1, chapterIndex: 1, chapterTitle: 'Two', label: 'Ch. 2 · p. 1', pageIndex: 1 },
            text: 'The second chapter.',
          },
        },
      ],
    })
    expect(await overlayClipsState(request(cookie), slug, { episode: '2' })).toEqual({ state: 'ready', clips: [] })
  })

  it('gives an episode’s clip the page’s own text, which a highlight of it must match, spacing and all', async () => {
    const { userId, cookie } = await signedIn()
    const audiobookId = await readyAudiobook(raw, userId, [20_000], ['Chapter 1'])
    const ebookId = await readyEbook(raw, userId, {
      chapters: ['One'],
      pages: [['<p>Before it.</p>', '<p>Late &amp;\n  slow, it came.</p>']],
    })
    await addClips(db(), userId, audiobookId, 0, [{ text: 'Late & slow, it came.', file: 1, beginMs: 0, endMs: 2000 }])
    await matchOverlay(db(), userId, audiobookId, ebookId)
    const slug = privateBookSlug(ebookId)
    const state = await overlayClipsState(request(cookie), slug, { episode: '1' })
    const book = await openTextBook(db(), userId, slug)
    const [clip] = state.state === 'ready' ? state.clips : []
    const page = (await book?.pages())?.[clip?.passage?.pageIndex ?? -1]
    expect(clip?.passage).toMatchObject({ page: 2, pageIndex: 1 })
    expect(clip?.passage?.text).toBe(page?.text.slice(clip?.start, clip?.end))
    expect(clip?.passage?.text).not.toBe('Late & slow, it came.')
    expect(clip?.passage?.text.replace(/\s+/g, ' ')).toBe('Late & slow, it came.')
  })

  it('gives a clip no text when its page is gone from the ebook', async () => {
    const { userId, cookie } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await matchOverlay(db(), userId, audiobookId, ebookId)
    await raw`update user_book_overlay_clips set page = 9 where book_id = ${audiobookId} and seq = 1`
    const state = await overlayClipsState(request(cookie), privateBookSlug(ebookId), { episode: '1' })
    const clips = state.state === 'ready' ? state.clips : []
    expect(clips.map((clip) => clip.passage?.text)).toEqual(['The harbour was quiet.', undefined])
    expect(clips[1]).not.toHaveProperty('passage')
  })

  it('answers none for a chapter or episode that can’t be one, and for a pair with no clips', async () => {
    const { userId, cookie } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    const slug = privateBookSlug(ebookId)
    await pairAudiobook(db(), userId, audiobookId, ebookId)
    expect(await overlayClipsState(request(cookie), slug, { chapter: 0 })).toEqual({ state: 'none' })
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await matchOverlay(db(), userId, audiobookId, ebookId)
    for (const of of [{ chapter: 1000 }, { chapter: -1 }, { episode: '0' }, { episode: 'one' }, { episode: '12345' }])
      expect(await overlayClipsState(request(cookie), slug, of), JSON.stringify(of)).toEqual({ state: 'none' })
  })

  it('leaves out a clip no audio chapter’s window holds', async () => {
    const { userId, cookie } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await matchOverlay(db(), userId, audiobookId, ebookId)
    await raw`update user_book_audio_chapters set duration_ms = 1000 where book_id = ${audiobookId} and position = 1`
    const state = await overlayClipsState(request(cookie), privateBookSlug(ebookId), { chapter: 1 })
    expect(state).toMatchObject({ state: 'ready', clips: [{ fromMs: 0, toMs: 1000 }] })
  })

  it('answers signed_out without a session', async () => {
    expect(await overlayClipsState(request(null), privateBookSlug(crypto.randomUUID()), { chapter: 0 })).toEqual({
      state: 'signed_out',
    })
  })
})

describe('POST /account/books/<id>/overlay', () => {
  function post(id: string, body: unknown, cookie: string | null): Promise<Response> {
    const headers: Record<string, string> = { 'content-type': 'application/json', origin }
    if (cookie) headers.cookie = cookie
    return handleOverlay(
      new Request(`${origin}/account/books/${id}/overlay`, { method: 'POST', headers, body: JSON.stringify(body) }),
      id,
    )
  }

  it('takes clips, then matches them', async () => {
    const { userId, cookie } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    const added = await post(audiobookId, { intent: 'clips', from: 0, clips: CLIPS }, cookie)
    expect(added.status).toBe(200)
    expect(await added.json()).toEqual({ stored: 5 })
    const matched = await post(audiobookId, { intent: 'match', ebook: ebookId }, cookie)
    expect(matched.status).toBe(200)
    expect(await matched.json()).toEqual({ matched: 4, total: 5 })
  })

  it('refuses a bad shape, too many clips at once, a gap, and a clip over 4,000 characters', async () => {
    const { userId, cookie } = await signedIn()
    const { audiobookId } = await narrated(userId)
    const clip = CLIPS[0] as OverlayClipInput
    const bodies = [
      { intent: 'clips', from: 0 },
      { intent: 'clips', from: -1, clips: [clip] },
      { intent: 'clips', from: 0, clips: [{ ...clip, extra: 1 }] },
      { intent: 'clips', from: 0, clips: [{ ...clip, endMs: clip.beginMs }] },
      { intent: 'clips', from: 0, clips: [{ ...clip, text: '' }] },
      { intent: 'clips', from: 0, clips: [{ ...clip, text: 'x'.repeat(4001) }] },
      { intent: 'clips', from: 0, clips: Array.from({ length: CLIP_BATCH + 1 }, () => clip) },
      { intent: 'clips', from: 1, clips: [clip] },
      { intent: 'clips', from: 0, clips: ['not a clip'] },
      { intent: 'match', ebook: 'not-an-id' },
      { intent: 'other' },
    ]
    for (const body of bodies) {
      const response = await post(audiobookId, body, cookie)
      expect([JSON.stringify(body).slice(0, 80), response.status]).toEqual([JSON.stringify(body).slice(0, 80), 400])
      expect(await response.json()).toEqual({ error: 'invalid' })
    }
  })

  it('refuses to match an ebook another of the reader’s audiobooks is paired with', async () => {
    const { userId, cookie } = await signedIn()
    const { audiobookId, ebookId } = await narrated(userId)
    const holder = await readyAudiobook(raw, userId)
    expect(await pairAudiobook(db(), userId, holder, ebookId)).toBe('ok')
    const taken = await post(audiobookId, { intent: 'match', ebook: ebookId }, cookie)
    expect([taken.status, await taken.json()]).toEqual([400, { error: 'invalid' }])
  })

  it('answers not_found for another reader’s audiobook or ebook, quota past the cap, and 401 signed out', async () => {
    const { userId, cookie } = await signedIn()
    const other = await signedIn()
    const { audiobookId } = await narrated(userId)
    const theirs = await readyEbook(raw, other.userId)
    expect((await post(audiobookId, { intent: 'clips', from: 0, clips: CLIPS }, other.cookie)).status).toBe(404)
    const notEbook = await post(audiobookId, { intent: 'match', ebook: theirs }, cookie)
    expect([notEbook.status, await notEbook.json()]).toEqual([404, { error: 'not_found' }])
    expect((await post('nope', { intent: 'match', ebook: theirs }, cookie)).status).toBe(404)
    await raw`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text)
      select ${audiobookId}, n, 1, n, n + 1, 'Words.' from generate_series(0, ${MAX_OVERLAY_CLIPS - 1}) as n`
    const full = await post(audiobookId, { intent: 'clips', from: MAX_OVERLAY_CLIPS, clips: [CLIPS[0]] }, cookie)
    expect([full.status, await full.json()]).toEqual([409, { error: 'quota', max: MAX_OVERLAY_CLIPS }])
    expect((await post(audiobookId, { intent: 'match', ebook: theirs }, null)).status).toBe(401)
  })
})

describe('the clips’ lifetime', () => {
  it('go with the audiobook, with its audio file, and with the account', async () => {
    const { userId } = await signedIn()
    const { audiobookId } = await narrated(userId)
    await addClips(db(), userId, audiobookId, 0, CLIPS)
    await raw`delete from user_book_audio_files where book_id = ${audiobookId} and n = 2`
    expect(await clipCount(audiobookId)).toBe(3)
    expect(await deleteBook(db(), userId, audiobookId)).toBeTruthy()
    expect(await clipCount(audiobookId)).toBe(0)

    const second = await narrated(userId)
    await addClips(db(), userId, second.audiobookId, 0, CLIPS)
    await raw`delete from users where id = ${userId}`
    expect(await clipCount(second.audiobookId)).toBe(0)
  })
})
