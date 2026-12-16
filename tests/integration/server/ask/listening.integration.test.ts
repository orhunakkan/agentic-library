import { afterAll, describe, expect } from 'vitest'
import type { BookText } from '~/server/ask/book-text'
import { listeningPlace } from '~/server/ask/listening'
import { pairAudiobook, saveChapterMap } from '~/server/audiobooks/pairing'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { type EbookRow, readyAudiobook, readyEbook, transcribedPieces } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

const db = () => getDb()
afterAll(closeDb)

const MINUTE = 60_000
const EBOOK = {
  title: 'Quiet Water',
  chapters: ['The Arrival', 'The Storm'],
  pages: [
    ['<p>The harbour was quiet. Boats slept on the water.</p>', '<p>Nobody came. The lamp went out.</p>'],
    ['<p>Morning came late. The old lantern still burned. She left at noon.</p>', '<p>It was over.</p>'],
  ],
} satisfies EbookRow

/** A reader with an audiobook of two ten-minute chapters, paired with its ebook unless told not to. */
async function listener({ paired = true } = {}) {
  const { id: userId } = await newReader(db())
  const audiobookId = await readyAudiobook(raw, userId, [10 * MINUTE, 10 * MINUTE], ['The Arrival', 'The Storm'])
  const ebookId = paired ? await readyEbook(raw, userId, EBOOK) : null
  if (ebookId) expect(await pairAudiobook(db(), userId, audiobookId, ebookId)).toBe('ok')
  const at = (episode: string, positionMs: number) => listeningPlace(db(), userId, audiobookId, { episode, positionMs })
  return { userId, audiobookId, ebookId, at }
}

/** Marks a sentence of the ebook as read at `startMs` of the audiobook's file. */
async function mark(audiobookId: string, seq: number, startMs: number, sentence: string, aligned = true) {
  for (const [chapter, pages] of EBOOK.pages.entries())
    for (const [i, html] of pages.entries()) {
      const start = html.replace(/<[^>]*>/g, '').indexOf(sentence)
      if (start < 0) continue
      await raw`
        insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text, ebook_chapter, page,
          start_offset, end_offset, aligned)
        values (${audiobookId}, ${seq}, 1, ${startMs}, ${startMs + 3000}, ${sentence}, ${chapter}, ${i + 1}, ${start},
          ${start + sentence.length}, ${aligned})`
      return
    }
  throw new Error(`not in the ebook: ${sentence}`)
}

const textOf = (text: BookText) => text.pages.flatMap((page) => page.blocks).join(' | ')

describe('where a listener is, at a sentence of the paired ebook', () => {
  it.each([
    ['a transcript', true],
    ['a narrated EPUB', false],
  ])('ends with the sentence being narrated, from the times of %s', async (_, aligned) => {
    const { audiobookId, ebookId, at } = await listener()
    await mark(audiobookId, 0, 10 * MINUTE + 1000, 'Morning came late.', aligned)
    await mark(audiobookId, 1, 10 * MINUTE + 4000, 'The old lantern still burned.', aligned)
    await mark(audiobookId, 2, 10 * MINUTE + 9000, 'She left at noon.', aligned)
    const place = await at('2', 5000)
    expect(place).toMatchObject({
      basis: 'sentence',
      where: '0:05 into audio chapter 2, “The Storm”',
      language: 'en',
      conversation: privateBookSlug(ebookId as string),
      pageIndex: 2,
      book: { found: { slug: privateBookSlug(ebookId as string), title: 'Quiet Water' } },
    })
    if ('problem' in place) throw new Error(place.problem)
    expect(textOf(place.book.text)).toBe(
      'The harbour was quiet. Boats slept on the water. | Nobody came. The lamp went out. | Morning came late. The old lantern still burned.',
    )
  })

  it('holds for two minutes after the sentence, and never takes one from the audio chapter before', async () => {
    const { audiobookId, at } = await listener()
    await mark(audiobookId, 0, 9 * MINUTE + 59_000, 'Nobody came.')
    expect(await at('1', 10 * MINUTE)).toMatchObject({ basis: 'sentence' })
    expect(await at('2', 1000)).toMatchObject({ basis: 'chapter' })
    await mark(audiobookId, 1, 10 * MINUTE, 'Morning came late.')
    expect(await at('2', 2 * MINUTE)).toMatchObject({ basis: 'sentence' })
    expect(await at('2', 2 * MINUTE + 1)).toMatchObject({ basis: 'chapter' })
  })

  it('falls back to the estimate when the sentence’s page is gone', async () => {
    const { audiobookId, at } = await listener()
    await mark(audiobookId, 0, 10 * MINUTE, 'Morning came late.')
    await raw`update user_book_overlay_clips set page = 40 where book_id = ${audiobookId}`
    expect(await at('2', 1000)).toMatchObject({ basis: 'chapter' })
  })
})

describe('where a listener is, in the audiobook’s transcript', () => {
  it('ends with the last word heard, and is the audiobook’s own conversation', async () => {
    const { audiobookId, at } = await listener({ paired: false })
    await transcribedPieces(raw, audiobookId, 'done', ['The rain fell. Everyone ran home.', 'Then it stopped.'])
    const place = await at('1', 1500)
    expect(place).toMatchObject({
      basis: 'transcript',
      where: '0:01 into audio chapter 1, “The Arrival”',
      conversation: privateBookSlug(audiobookId),
      book: { found: { slug: privateBookSlug(audiobookId), title: 'Heard' } },
    })
    if ('problem' in place) throw new Error(place.problem)
    expect(textOf(place.book.text)).toBe('The rain fell.')
    expect(place.book.text.pages[0]?.href).toBe(`/account/books/${audiobookId}?listen=1&at=0`)
  })

  it('answers for what a transcript under way covers, and says how far it has got for the rest', async () => {
    const { audiobookId, at } = await listener({ paired: false })
    await transcribedPieces(raw, audiobookId, 'waiting', ['The rain fell.', null, 'It stopped.', null])
    expect(await at('1', 5 * MINUTE)).toMatchObject({ basis: 'transcript' })
    expect(await at('1', 5 * MINUTE + 1)).toEqual({ problem: 'transcribing', done: 2, pieces: 4 })
    /** A piece done past the gap is no help: what came between would be missing without a word. */
    expect(await at('2', 2 * MINUTE)).toEqual({ problem: 'transcribing', done: 2, pieces: 4 })
  })

  it('needs the rest of one that stopped, and more listening when nothing has been said', async () => {
    const { audiobookId, at } = await listener({ paired: false })
    await transcribedPieces(raw, audiobookId, 'stopped', ['', null])
    expect(await at('1', MINUTE)).toEqual({ problem: 'too_early' })
    expect(await at('2', MINUTE)).toEqual({ problem: 'no_text' })
  })

  it('is used for a pair whose sentences weren’t found near the place, in the ebook’s conversation', async () => {
    const { audiobookId, ebookId, at } = await listener()
    await transcribedPieces(raw, audiobookId, 'done', ['The rain fell.', '', '', ''])
    expect(await at('1', 3 * MINUTE)).toMatchObject({
      basis: 'transcript',
      conversation: privateBookSlug(ebookId as string),
      book: { found: { slug: privateBookSlug(audiobookId) } },
    })
  })
})

describe('where a listener is, by the chapters matched', () => {
  it('ends with the last whole page before the estimate', async () => {
    const { ebookId, at } = await listener()
    const place = await at('2', 2 * MINUTE)
    expect(place).toMatchObject({ basis: 'chapter', pageIndex: 1, conversation: privateBookSlug(ebookId as string) })
    if ('problem' in place) throw new Error(place.problem)
    expect(textOf(place.book.text)).toBe(
      'The harbour was quiet. Boats slept on the water. | Nobody came. The lamp went out.',
    )
    expect(await at('2', 10 * MINUTE)).toMatchObject({ pageIndex: 2 })
  })

  it('is too early before a page’s worth, or with nothing matched yet', async () => {
    const { userId, audiobookId, at } = await listener()
    expect(await at('1', MINUTE)).toEqual({ problem: 'too_early' })
    await saveChapterMap(db(), userId, audiobookId, [null, 1])
    expect(await at('1', 9 * MINUTE)).toEqual({ problem: 'too_early' })
  })
})

describe('a place with nothing to answer from', () => {
  it('says an audiobook with neither an ebook nor a transcript has no text', async () => {
    const { at } = await listener({ paired: false })
    expect(await at('1', 5 * MINUTE)).toEqual({ problem: 'no_text' })
  })

  it('finds no audio chapter the book lacks, no text book and no other reader’s audiobook', async () => {
    const { userId, audiobookId, ebookId, at } = await listener()
    const missing = { problem: 'not_found' }
    expect(await at('3', 0)).toEqual(missing)
    expect(await at('01', 0)).toEqual(missing)
    expect(await listeningPlace(db(), userId, ebookId as string, { episode: '1', positionMs: 0 })).toEqual(missing)
    const other = await newReader(db())
    const theirs = listeningPlace(db(), other.id, audiobookId, { episode: '2', positionMs: 5 * MINUTE })
    expect(await theirs).toEqual(missing)
  })
})
