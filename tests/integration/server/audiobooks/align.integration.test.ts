import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { alignAudiobook } from '~/server/audiobooks/align-place'
import { addClips, matchOverlay } from '~/server/audiobooks/overlay'
import { overlayClipsState } from '~/server/audiobooks/overlay-read'
import { chapterMap, pairAudiobook, rematch, saveChapterMap, unpairAudiobook } from '~/server/audiobooks/pairing'
import { postTranscript } from '~/server/audiobooks/transcript-form'
import { workTranscripts } from '~/server/audiobooks/transcript-worker'
import { deleteTranscript, startTranscript } from '~/server/audiobooks/transcripts'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { deleteBook } from '~/server/user-books'
import { privateBookSlug } from '~/shared/content/book-slug'
import { type CompatibleStub, startCompatibleStub } from '../../../stubs/compatible-stub'
import { audibleAudiobook, type EbookRow, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { signedInReader } from '../../../support/server/users'

const db = () => getDb()
const config = getConfig()
const root = mkdtempSync(join(tmpdir(), 'align-'))

/** What is said in each of the audiobook's two files, each a chapter of its own: the second and third of the ebook. */
const SAID = [
  'The Arrival. The harbour was quiet that morning. Boats slept on the grey water, and nobody came.',
  'The Storm. Morning came late on Thursday. The old lantern still burned in the window.',
]
const EBOOK = {
  title: 'Quiet Water',
  chapters: ['Contents', 'The Arrival', 'The Storm'],
  pages: [
    ['<p>One arrival, one storm.</p>'],
    [
      '<h2>The Arrival</h2><p>The harbour was quiet that morning.</p><pre>the harbour was quiet</pre>',
      '<p>Boats slept on the grey water, and nobody came.</p>',
    ],
    ['<h2>The Storm</h2><p>Morning came late on Thursday. The old lantern still burned in the window.</p>'],
  ],
} satisfies EbookRow

let server: CompatibleStub
beforeAll(async () => {
  server = await startCompatibleStub()
})
afterAll(async () => {
  await server.close()
  await closeDb()
  rmSync(root, { recursive: true, force: true })
})
beforeEach(() => {
  config.audiobooksDir = root
  config.transcription = { baseUrl: server.base, model: 'base' }
  hear(SAID)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** Has the server hear each text in turn, a word every half second. */
function hear(texts: readonly string[]) {
  const left = [...texts]
  server.transcribe = () => {
    const words = (left.shift() ?? '').split(' ')
    return { body: { text: 'x', words: words.map((word, i) => ({ word, start: i / 2, end: i / 2 + 0.4 })) } }
  }
}

async function reader() {
  const { user, cookie } = await signedInReader(db())
  const bookId = await audibleAudiobook(raw, root, user.id, SAID.length)
  return { userId: user.id, cookie, bookId }
}

async function transcribed(userId: number, bookId: string) {
  expect(await startTranscript(db(), userId, bookId, 'server')).toBe('ok')
  await workTranscripts(db())
}

/** A reader with a transcribed audiobook paired with its ebook. */
async function marked() {
  const made = await reader()
  const ebookId = await readyEbook(raw, made.userId, EBOOK)
  expect(await pairAudiobook(db(), made.userId, made.bookId, ebookId)).toBe('ok')
  await transcribed(made.userId, made.bookId)
  return { ...made, ebookId }
}

const request = (cookie: string) => new Request(config.appOrigin, { headers: { cookie } })
/** The sentences marked as one audio chapter plays, as the reader gets them, with the time each starts. */
async function marksOf(cookie: string, ebookId: string, episode: string) {
  const state = await overlayClipsState(request(cookie), privateBookSlug(ebookId), { episode })
  return state.state === 'ready' ? state.clips.map((clip) => [clip.passage?.text, clip.fromMs]) : state.state
}
const clips = async (bookId: string) =>
  (await raw`select seq, text, aligned from user_book_overlay_clips where book_id = ${bookId} order by seq`).map(
    (row) => ({ ...row }),
  )
const counts = async (bookId: string) => ({
  ...(await raw`select matched, sentences from audio_transcripts where book_id = ${bookId}`)[0],
})

const FIRST = [
  ['The Arrival', 0],
  ['The harbour was quiet that morning.', 1000],
  ['Boats slept on the grey water, and nobody came.', 4000],
]
const SECOND = [
  ['The Storm', 0],
  ['Morning came late on Thursday.', 1000],
  ['The old lantern still burned in the window.', 3500],
]

describe('marking a paired ebook from its audiobook’s transcript', () => {
  it('marks each sentence as its audio chapter plays, once the transcript is done', async () => {
    const { cookie, bookId, ebookId } = await marked()
    expect(await marksOf(cookie, ebookId, '1')).toEqual(FIRST)
    expect(await marksOf(cookie, ebookId, '2')).toEqual(SECOND)
    /** Seven sentences, the contents page's among them; the code isn't one. */
    expect(await counts(bookId)).toEqual({ matched: 6, sentences: 7 })
    expect((await clips(bookId)).every((clip) => clip.aligned)).toBe(true)
    const chapter = await overlayClipsState(request(cookie), privateBookSlug(ebookId), { chapter: 1 })
    expect(chapter).toMatchObject({
      state: 'ready',
      clips: [
        { episode: '1', fromMs: 0, toMs: 900, pageHref: `/read/${privateBookSlug(ebookId)}/two`, start: 0, end: 11 },
        { episode: '1', fromMs: 1000, toMs: 3900 },
        { episode: '1', fromMs: 4000, pageHref: `/read/${privateBookSlug(ebookId)}/two/2` },
      ],
    })
  })

  it('maps the chapters it found, though their titles differ, and leaves the others as they were', async () => {
    const { userId, bookId } = await reader()
    const ebookId = await readyEbook(raw, userId, EBOOK)
    await pairAudiobook(db(), userId, bookId, ebookId)
    await saveChapterMap(db(), userId, bookId, [0, 0])
    hear([SAID[0] as string, ''])
    await transcribed(userId, bookId)
    expect((await chapterMap(db(), userId, bookId))?.map).toEqual([1, 0])
  })

  it('marks an ebook paired after the transcript was made', async () => {
    const { userId, cookie, bookId } = await reader()
    await transcribed(userId, bookId)
    expect(await counts(bookId)).toEqual({ matched: null, sentences: null })
    const ebookId = await readyEbook(raw, userId, EBOOK)
    await pairAudiobook(db(), userId, bookId, ebookId)
    expect(await marksOf(cookie, ebookId, '2')).toEqual(SECOND)
  })

  it('replaces the marks when another ebook is paired, and leaves none of one that doesn’t match', async () => {
    const { userId, cookie, bookId, ebookId } = await marked()
    const edition = await readyEbook(raw, userId, {
      title: 'Quiet Water, abridged',
      chapters: ['All of it'],
      pages: [['<p>Morning came late on Thursday. The old lantern still burned in the window.</p>']],
    })
    expect(await pairAudiobook(db(), userId, bookId, edition)).toBe('ok')
    expect(await marksOf(cookie, edition, '1')).toEqual([])
    expect(await marksOf(cookie, edition, '2')).toEqual(SECOND.slice(1))
    expect(await marksOf(cookie, ebookId, '1')).toBe('none')

    const other = await readyEbook(raw, userId, {
      title: 'Cakes',
      chapters: ['Chapter 1', 'Chapter 2'],
      pages: [['<p>Beat two eggs with sugar until pale.</p>'], ['<p>Bake for an hour, then let it cool.</p>']],
    })
    expect(await pairAudiobook(db(), userId, bookId, other)).toBe('ok')
    expect(await marksOf(cookie, other, '1')).toBe('none')
    expect(await clips(bookId)).toEqual([])
    expect(await counts(bookId)).toEqual({ matched: 0, sentences: 2 })
    /** With nothing found, the chapters stay matched by their titles. */
    expect((await chapterMap(db(), userId, bookId))?.map).toEqual([0, 1])
  })

  it('leaves none of the old ebook’s marks when the new one can’t be matched', async () => {
    const { userId, bookId } = await marked()
    const broken = await readyEbook(raw, userId, EBOOK)
    await raw`update user_book_chapters set pages = ${raw.json([7])} where book_id = ${broken} and position = 1`
    await expect(pairAudiobook(db(), userId, bookId, broken)).rejects.toThrow()
    expect(await clips(bookId)).toEqual([])
    expect(await counts(bookId)).toEqual({ matched: null, sentences: null })
  })

  it('takes the marks away when the two are unpaired, and puts them back when paired again', async () => {
    const { userId, cookie, bookId, ebookId } = await marked()
    expect(await unpairAudiobook(db(), userId, bookId)).toBe(true)
    expect(await clips(bookId)).toEqual([])
    expect(await counts(bookId)).toEqual({ matched: null, sentences: null })
    await pairAudiobook(db(), userId, bookId, ebookId)
    expect(await marksOf(cookie, ebookId, '1')).toEqual(FIRST)
  })

  it('deletes the marks with the ebook, and marks another paired after it', async () => {
    const { userId, cookie, bookId, ebookId } = await marked()
    await deleteBook(db(), userId, ebookId)
    expect(await marksOf(cookie, ebookId, '1')).toBe('none')
    /** The marks hold the ebook's own sentences, so they go with it. */
    expect(await clips(bookId)).toEqual([])
    expect(await counts(bookId)).toEqual({ matched: null, sentences: null })
    const again = await readyEbook(raw, userId, EBOOK)
    await pairAudiobook(db(), userId, bookId, again)
    expect(await marksOf(cookie, again, '1')).toEqual(FIRST)
    expect(await clips(bookId)).toHaveLength(6)
  })

  it('matches again on request, with the ebook as it is now', async () => {
    const { userId, cookie, bookId, ebookId } = await marked()
    await raw`
      update user_book_chapters set pages = ${raw.json(['<p>Nobody came. The harbour was quiet that morning.</p>'])}
      where book_id = ${ebookId} and position = 1`
    expect(await rematch(db(), userId, bookId)).toBe('ok')
    expect(await marksOf(cookie, ebookId, '1')).toEqual([['The harbour was quiet that morning.', 1000]])
  })

  it('deletes the marks with the transcript', async () => {
    const { userId, cookie, bookId, ebookId } = await marked()
    expect(await deleteTranscript(db(), userId, bookId)).toBe('ok')
    expect(await marksOf(cookie, ebookId, '1')).toBe('none')
  })
})

describe('what a transcript never changes', () => {
  it('keeps a narrated EPUB’s own timings through pairing, matching again and unpairing', async () => {
    const { userId, cookie, bookId } = await reader()
    const ebookId = await readyEbook(raw, userId, EBOOK)
    await addClips(db(), userId, bookId, 0, [
      { text: 'The harbour was quiet that morning.', file: 1, beginMs: 7000, endMs: 8000 },
    ])
    await matchOverlay(db(), userId, bookId, ebookId)
    const own = await clips(bookId)
    expect(own).toEqual([{ seq: 0, text: 'The harbour was quiet that morning.', aligned: false }])
    /** A transcript can't be started for such a book; one that is there anyway is left alone. */
    await raw`insert into audio_transcripts (book_id, source, model, state) values (${bookId}, 'server', 'base', 'done')`
    for (const change of [
      () => rematch(db(), userId, bookId),
      () => unpairAudiobook(db(), userId, bookId),
      () => pairAudiobook(db(), userId, bookId, ebookId),
      () => deleteTranscript(db(), userId, bookId),
    ]) {
      await change()
      expect(await clips(bookId)).toEqual(own)
    }
    expect(await marksOf(cookie, ebookId, '1')).toEqual([['The harbour was quiet that morning.', 7000]])
  })

  it('refuses a narrated EPUB’s clips for an audiobook that has a transcript', async () => {
    const { userId, bookId } = await marked()
    const before = await clips(bookId)
    const clip = { text: 'Words.', file: 1, beginMs: 0, endMs: 1000 }
    expect(await addClips(db(), userId, bookId, before.length, [clip])).toBe('invalid')
    expect(await clips(bookId)).toEqual(before)
  })

  it('marks nothing for an ebook the audiobook has left meanwhile, or from a transcript that isn’t done', async () => {
    const { userId, bookId, ebookId } = await marked()
    const second = await readyEbook(raw, userId, EBOOK)
    const before = await clips(bookId)
    expect(await alignAudiobook(db(), userId, bookId, second)).toBeNull()
    expect(await clips(bookId)).toEqual(before)
    await raw`update audio_transcripts set state = 'stopped' where book_id = ${bookId}`
    expect(await alignAudiobook(db(), userId, bookId, ebookId)).toBeNull()
  })

  it('keeps the marks of other audiobooks, and a narrated EPUB’s clips, when an ebook is deleted', async () => {
    const { userId, bookId } = await marked()
    await deleteBook(db(), userId, await readyEbook(raw, userId, EBOOK))
    expect(await clips(bookId)).toHaveLength(6)
    const narrated = await audibleAudiobook(raw, root, userId, SAID.length)
    const ebookId = await readyEbook(raw, userId, EBOOK)
    await addClips(db(), userId, narrated, 0, [{ text: 'Words.', file: 1, beginMs: 0, endMs: 1000 }])
    await matchOverlay(db(), userId, narrated, ebookId)
    await deleteBook(db(), userId, ebookId)
    expect(await clips(narrated)).toHaveLength(1)
  })

  it('matches though the end of the transcript couldn’t be recorded', async () => {
    const { userId, bookId } = await reader()
    const ebookId = await readyEbook(raw, userId, EBOOK)
    await pairAudiobook(db(), userId, bookId, ebookId)
    expect(await startTranscript(db(), userId, bookId, 'server')).toBe('ok')
    await raw`alter table audit_events add constraint no_ends check (event <> 'book.transcript_ended')`
    try {
      await workTranscripts(db())
    } finally {
      await raw`alter table audit_events drop constraint no_ends`
    }
    expect(await counts(bookId)).toEqual({ matched: 6, sentences: 7 })
    expect(console.error).toHaveBeenCalled()
  })

  it('matches again from the transcript’s own form, keeping the reader’s matches of chapters it has no words of', async () => {
    const { userId, bookId } = await reader()
    const ebookId = await readyEbook(raw, userId, EBOOK)
    hear([SAID[0] as string, ''])
    await transcribed(userId, bookId)
    const again = () => postTranscript(db(), { userId, ip: null }, bookId, 'transcript-match', new FormData())
    expect(await again()).toBe('error=transcript-changed')
    await pairAudiobook(db(), userId, bookId, ebookId)
    await saveChapterMap(db(), userId, bookId, [1, 0])
    await raw`delete from user_book_overlay_clips`
    expect(await again()).toBe('status=transcript-matched')
    expect(await clips(bookId)).toHaveLength(3)
    expect((await chapterMap(db(), userId, bookId))?.map).toEqual([1, 0])
  })

  it('finishes the transcript though matching it fails', async () => {
    const { userId, bookId } = await reader()
    const ebookId = await readyEbook(raw, userId, EBOOK)
    await pairAudiobook(db(), userId, bookId, ebookId)
    /** A page that isn't text, which the book can't be opened with. */
    await raw`update user_book_chapters set pages = ${raw.json([7])} where book_id = ${ebookId} and position = 1`
    await transcribed(userId, bookId)
    expect((await raw`select state from audio_transcripts`)[0]?.state).toBe('done')
    expect(await counts(bookId)).toEqual({ matched: null, sentences: null })
    expect(console.error).toHaveBeenCalled()
  })
})
