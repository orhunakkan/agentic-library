import { describe, expect, it, vi } from 'vitest'
import { alignSentences, type SpokenWord, tokensOf } from '~/shared/audiobooks/align'

/** A repeatable series of numbers from 0 up to 1 (mulberry32), so each run makes the same books. */
function series(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const SYLLABLES = ['ba', 'ke', 'li', 'mo', 'nu', 'ra', 'se', 'ti', 'vo', 'zu', 'cha', 'dre', 'pli', 'sto', 'gru']
/** Words from common to rare: the first few are said all the time, as "the" and "of" are. */
const VOCABULARY = Array.from({ length: 3000 }, (_, i) => {
  const at = (n: number) => SYLLABLES[n % SYLLABLES.length] as string
  return at(i) + at(Math.floor(i / 15)) + (i >= 225 ? at(Math.floor(i / 225)) : '')
})

/** A book of sentences of 4 to 17 words, most of them common ones. */
function bookOf(words: number, seed = 1): string[] {
  const next = series(seed)
  const sentences: string[] = []
  for (let left = words; left > 0; ) {
    const length = 4 + Math.floor(next() * 14)
    const picked = Array.from({ length }, () => VOCABULARY[Math.floor(next() ** 3 * VOCABULARY.length)] as string)
    sentences.push(`${picked.join(' ')}.`)
    left -= length
  }
  return sentences
}

/** The sentences as a narrator says them, a word each 300 ms, all in one file unless told otherwise. */
const spoken = (sentences: readonly string[], fileN = 1): SpokenWord[] =>
  sentences
    .flatMap((sentence) => sentence.split(/\s+/))
    .map((text, i) => ({ text, fileN, startMs: i * 300, endMs: i * 300 + 280 }))

const pause = async () => {}

/** Where each sentence is said when nothing is missing or wrong. */
function exactTimes(sentences: readonly string[]) {
  let word = 0
  return sentences.map((sentence) => {
    const first = word
    word += sentence.split(/\s+/).length
    return { fileN: 1, startMs: first * 300, endMs: (word - 1) * 300 + 280 }
  })
}

describe('tokensOf', () => {
  it('drops case, accents, apostrophes and punctuation, and folds forms that look alike', () => {
    expect(tokensOf('“Don’t stop,” said Zoë — İSTANBUL, 1984!')).toEqual([
      'dont',
      'stop',
      'said',
      'zoe',
      'istanbul',
      '1984',
    ])
    expect(tokensOf('ﬁne Ｆｕｌｌ étude')).toEqual(['fine', 'full', 'etude'])
  })

  it('takes each character of a script without spaces as a token, with its voicing marks', () => {
    expect(tokensOf('吾輩は、ABCが猫')).toEqual(['吾', '輩', 'は', 'abc', 'が', '猫'])
  })

  it('keeps the vowel signs of a word in it, and drops the points Hebrew and Arabic are mostly written without', () => {
    expect(tokensOf('हिन्दी किताब')).toEqual(['हिन्दी', 'किताब'])
    expect(tokensOf('שָׁלוֹם كِتَابٌ')).toEqual(['שלום', 'كتاب'])
    /** The maqaf joins two words, as a hyphen does. */
    expect(tokensOf('בֵּית־סֵפֶר')).toEqual(['בית', 'ספר'])
  })

  it('finds none in marks alone', () => {
    expect(tokensOf(' — … ')).toEqual([])
  })
})

describe('alignSentences', () => {
  it('times every sentence of an exact transcript from its first word to its last', async () => {
    const book = bookOf(5000)
    expect(await alignSentences(book, spoken(book), pause)).toEqual(exactTimes(book))
  })

  it('times nearly every sentence when one word in ten was heard wrong', async () => {
    const book = bookOf(5000)
    const next = series(7)
    const heard = spoken(book).map((word) => (next() < 0.1 ? { ...word, text: 'xyzzy' } : word))
    const times = await alignSentences(book, heard, pause)
    const right = exactTimes(book)
    expect(times.filter(Boolean).length).toBeGreaterThan(book.length * 0.97)
    for (const [i, time] of times.entries()) {
      if (!time) continue
      /** A wrong first or last word moves a mark by a few words at most. */
      expect(Math.abs(time.startMs - (right[i]?.startMs ?? 0)), `sentence ${i}`).toBeLessThan(2500)
      expect(Math.abs(time.endMs - (right[i]?.endMs ?? 0)), `sentence ${i}`).toBeLessThan(2500)
    }
  })

  it('leaves a chapter the narrator skipped unmarked, and marks what follows it', async () => {
    const book = bookOf(30_000)
    const third = Math.floor(book.length / 3)
    const said = [...book.slice(0, third), ...book.slice(2 * third)]
    const times = await alignSentences(book, spoken(said), pause)
    const right = exactTimes(said)
    expect(times.slice(0, third - 1)).toEqual(right.slice(0, third - 1))
    expect(times.slice(2 * third + 1)).toEqual(right.slice(third + 1))
    expect(times.slice(third, 2 * third).filter(Boolean).length).toBeLessThan(third * 0.02)
  })

  it('passes over an introduction and credits that aren’t in the book', async () => {
    const book = bookOf(3000)
    const said = ['This is a Folio recording, read by nobody in particular.', ...book, 'The end. Produced for tests.']
    expect(await alignSentences(book, spoken(said), pause)).toEqual(exactTimes(said).slice(1, -1))
  })

  it('matches Japanese by its characters', async () => {
    const next = series(3)
    const kana = Array.from('あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめも猫犬山川空海')
    const book = Array.from(
      { length: 300 },
      () => `${Array.from({ length: 12 }, () => kana[Math.floor(next() * kana.length)]).join('')}。`,
    )
    /** Whisper gives a few characters at a time, with no regard for the sentence. */
    const chunks = book.join('').match(/.{1,3}/gu) ?? []
    const words = chunks.map((text, i) => ({ text, fileN: 1, startMs: i * 500, endMs: i * 500 + 500 }))
    const times = await alignSentences(book, words, pause)
    expect(times.every(Boolean)).toBe(true)
    expect(times[100]?.startMs).toBe(Math.floor((100 * 13) / 3) * 500)
  })

  it('marks nothing of another book, though both are full of the same common words', async () => {
    const times = await alignSentences(bookOf(20_000, 1), spoken(bookOf(20_000, 2)), pause)
    expect(times.some(Boolean)).toBe(false)
  })

  it('marks nothing of another volume that shares a foreword, but marks a part of the book read alone', async () => {
    const book = bookOf(10_000, 1)
    const foreword = book.slice(0, Math.floor(book.length / 10))
    const volume = [...foreword, ...bookOf(9000, 2)]
    expect((await alignSentences(book, spoken(volume), pause)).some(Boolean)).toBe(false)
    const alone = await alignSentences(book, spoken(foreword), pause)
    expect(alone.filter(Boolean)).toHaveLength(foreword.length)
  })

  it('marks nothing when nothing was said, and answers a book of nothing', async () => {
    expect(await alignSentences(['Once upon a time.', '—'], [], pause)).toEqual([null, null])
    expect(await alignSentences([], spoken(['Once upon a time.']), pause)).toEqual([])
  })

  it('needs three words in five of a sentence, and every word of one or two', async () => {
    const book = bookOf(500)
    const asked = ['One two three four five.', 'Yes indeed.', 'Six seven eight nine ten.', 'No.']
    const said = ['one two three wrong wrong', 'yes wrong', 'six seven wrong wrong wrong', 'no']
    const times = await alignSentences([...book, ...asked, ...book], spoken([...book, ...said, ...book]), pause)
    expect(times.slice(book.length, book.length + 4).map(Boolean)).toEqual([true, false, false, true])
  })

  it('doesn’t mark a sentence whose words are in two files', async () => {
    const book = bookOf(200)
    const words = spoken(book)
    const middle = Math.floor(words.length / 2)
    const split = words.map((word, i) =>
      i < middle ? word : { ...word, fileN: 2, startMs: (i - middle) * 300, endMs: (i - middle) * 300 + 280 },
    )
    const times = await alignSentences(book, split, pause)
    expect(times.filter((time) => time === null).length).toBeLessThanOrEqual(1)
    expect(times.at(-1)).toMatchObject({ fileN: 2 })
    for (const time of times) if (time) expect(time.endMs).toBeGreaterThan(time.startMs)
  })

  it('gives a sentence some time, even when its words were given none', async () => {
    const book = bookOf(100)
    const words = spoken(book).map((word) => ({ ...word, startMs: 5000, endMs: 5000 }))
    expect((await alignSentences(book, words, pause))[0]).toEqual({ fileN: 1, startMs: 5000, endMs: 5001 })
  })

  it('matches 100,000 words in under 5 seconds, pausing as it goes', async () => {
    const book = bookOf(100_000)
    const next = series(9)
    const heard = spoken(book).map((word) => (next() < 0.08 ? { ...word, text: 'xyzzy' } : word))
    const paused = vi.fn(pause)
    const started = performance.now()
    const times = await alignSentences(book, heard, paused)
    expect(performance.now() - started).toBeLessThan(5000)
    expect(times.filter(Boolean).length).toBeGreaterThan(book.length * 0.97)
    expect(paused.mock.calls.length).toBeGreaterThan(100)
  }, 20_000)
})
