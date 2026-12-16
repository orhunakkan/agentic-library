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
async function listener({
  paired = true,
  ebook = EBOOK as EbookRow,
  lengths = [10 * MINUTE, 10 * MINUTE],
  titles = ['The Arrival', 'The Storm'],
} = {}) {
  const { id: userId } = await newReader(db())
  const audiobookId = await readyAudiobook(raw, userId, lengths, titles)
  const ebookId = paired ? await readyEbook(raw, userId, ebook) : null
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

  it('leaves out a sentence that begins just at the place, as at either edge of an audio chapter', async () => {
    const { audiobookId, at } = await listener()
    await mark(audiobookId, 0, 9 * MINUTE, 'Nobody came.')
    await mark(audiobookId, 1, 10 * MINUTE, 'Morning came late.')
    const end = await at('1', 10 * MINUTE)
    if ('problem' in end) throw new Error(end.problem)
    expect(textOf(end.book.text)).not.toContain('Morning')
    expect(end.pageIndex).toBe(1)
    expect(await at('2', 0)).toMatchObject({ basis: 'chapter', pageIndex: 1 })
    expect(await at('2', 1)).toMatchObject({ basis: 'sentence', pageIndex: 2 })
  })

  it('gives as much of a long clip as has been read, by whole sentences, and all of it once it is over', async () => {
    const { audiobookId, at } = await listener()
    const paragraph = 'Morning came late. The old lantern still burned. She left at noon.'
    await mark(audiobookId, 0, 10 * MINUTE, paragraph, false)
    await raw`update user_book_overlay_clips set end_ms = start_ms + 60000 where book_id = ${audiobookId}`
    const lastAt = async (ms: number) => {
      const place = await at('2', ms)
      return 'problem' in place ? place.problem : place.book.text.pages.at(-1)?.blocks
    }
    expect(await lastAt(1000)).toEqual(['Morning came late.'])
    expect(await lastAt(30_000)).toEqual(['Morning came late. The old lantern still burned.'])
    expect(await lastAt(59_000)).toEqual([paragraph])
    expect(await lastAt(70_000)).toEqual([paragraph])
  })

  it('gives a clip of several paragraphs one at a time, though nothing parts them in the page’s text', async () => {
    const paragraphs = ['“Who did it?”', '“The butler,” she said.', 'Nobody moved.', 'Then Anna fell dead.']
    const ebook = { ...EBOOK, pages: [EBOOK.pages[0] as string[], [paragraphs.map((p) => `<p>${p}</p>`).join('')]] }
    const { audiobookId, at } = await listener({ ebook })
    const clip = paragraphs.join('')
    await raw`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text, ebook_chapter, page,
        start_offset, end_offset)
      values (${audiobookId}, 0, 1, ${10 * MINUTE}, ${11 * MINUTE}, ${clip}, 1, 1, 0, ${clip.length})`
    const place = await at('2', 30_000)
    if ('problem' in place) throw new Error(place.problem)
    expect(place.book.text.pages.at(-1)?.blocks).toEqual(paragraphs.slice(0, 2))
  })

  it('waits out the twenty seconds a sentence may really be said in, when OpenAI gave its words no times', async () => {
    const { audiobookId, at } = await listener()
    await mark(audiobookId, 0, 10 * MINUTE, 'Morning came late.')
    await mark(audiobookId, 1, 10 * MINUTE + 5000, 'The old lantern still burned.')
    await raw`insert into audio_transcripts (book_id, source, model, state) values (${audiobookId}, 'openai', 'x', 'done')`
    expect(await at('2', 20_000)).toMatchObject({ basis: 'chapter' })
    const place = await at('2', 21_000)
    if ('problem' in place) throw new Error(place.problem)
    expect(place.basis).toBe('sentence')
    expect(place.book.text.pages.at(-1)?.blocks).toEqual(['Morning came late.'])
  })

  it('leaves out an ebook chapter that a later audio chapter reads, such as an introduction read last', async () => {
    const { userId, audiobookId, at } = await listener()
    await mark(audiobookId, 0, 1000, 'Morning came late.')
    await saveChapterMap(db(), userId, audiobookId, [1, 0])
    const place = await at('1', 2000)
    if ('problem' in place) throw new Error(place.problem)
    expect(textOf(place.book.text)).toBe('Morning came late.')
    /** With no sentence near, the estimate gives no whole page of the second chapter, and none of the first. */
    expect(await at('1', 10 * MINUTE)).toEqual({ problem: 'too_early' })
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
    expect(await at('2', MINUTE)).toEqual({ problem: 'no_text', paired: false })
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

  it('doesn’t take matches left from a deleted transcript for the reader’s own', async () => {
    const { userId, audiobookId, at } = await listener({ titles: ['Side one', 'Side two'] })
    await saveChapterMap(db(), userId, audiobookId, [1, 1])
    /** As much of the first chapter at most as half the time, though the match says all of it has been read. */
    const place = await at('1', 9 * MINUTE)
    if ('problem' in place) throw new Error(place.problem)
    expect(textOf(place.book.text)).toBe('The harbour was quiet. Boats slept on the water.')
  })

  it('leaves the notes and the index at the end of an ebook out of what a narrator reads', async () => {
    const page = (word: string) => `<p>${`${word} `.repeat(100).trim()}.</p>`
    const { at } = await listener({
      titles: ['Side one', 'Side two'],
      ebook: { chapters: ['All of it', 'Notes'], pages: [['a', 'b', 'c', 'd'].map(page), Array(12).fill(page('n'))] },
    })
    const place = await at('2', 10 * MINUTE)
    if ('problem' in place) throw new Error(place.problem)
    expect(place.pageIndex).toBe(2)
  })

  it('goes by the share of the whole book where an audiobook has no chapters of its own', async () => {
    const page = (word: string) => `<p>${`${word} `.repeat(100).trim()}.</p>`
    const names = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
    const { at } = await listener({
      lengths: [60, 60, 60].map((minutes) => minutes * MINUTE),
      titles: ['Part 1', 'Part 2', 'Part 3'],
      ebook: { chapters: ['First', 'Second'], pages: [names.slice(0, 5).map(page), names.slice(5).map(page)] },
    })
    const place = await at('2', 0)
    if ('problem' in place) throw new Error(place.problem)
    /** A third of the time has gone by, so less than a third of the pages may have been heard. */
    expect(place.pageIndex).toBeLessThanOrEqual(2)
    expect(await at('1', 0)).toEqual({ problem: 'too_early' })
  })
})

describe('a place with nothing to answer from', () => {
  it('says an audiobook with neither an ebook nor a transcript has no text', async () => {
    const { at } = await listener({ paired: false })
    expect(await at('1', 5 * MINUTE)).toEqual({ problem: 'no_text', paired: false })
  })

  it('says so too of a pair with no chapter matched, rather than to listen on for ever', async () => {
    const { userId, audiobookId, at } = await listener()
    await saveChapterMap(db(), userId, audiobookId, [null, null])
    expect(await at('2', 9 * MINUTE)).toEqual({ problem: 'no_text', paired: true })
    await transcribedPieces(raw, audiobookId, 'waiting', ['The rain fell.', null])
    expect(await at('2', 9 * MINUTE)).toEqual({ problem: 'transcribing', done: 1, pieces: 2 })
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
