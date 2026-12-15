import { describe, expect, it } from 'vitest'
import {
  type RsvpWord,
  rsvpPage,
  rsvpWords,
  SPEED_READING_KEY,
  sentenceWord,
  speedReadingPace,
  stepSpeedPace,
  wordIndexAt,
  wordMs,
} from '~/client/features/reader/speed-reading'
import { sentenceSpans } from '~/shared/read-aloud/sentences'

const texts = (words: readonly RsvpWord[]) => words.map((w) => w.text)

describe('rsvpWords', () => {
  it('splits English into words, with punctuation kept on the word before it', () => {
    const text = 'Trust thyself: every heart vibrates, to that “iron string.” Whoso would be a man!'
    const words = rsvpWords(text, 'en')
    expect(texts(words)).toEqual([
      'Trust',
      'thyself:',
      'every',
      'heart',
      'vibrates,',
      'to',
      'that',
      '“iron',
      'string.”',
      'Whoso',
      'would',
      'be',
      'a',
      'man!',
    ])
    for (const word of words) expect(text.slice(word.start, word.end)).toBe(word.text)
  })

  it('splits Japanese, which has no spaces, into its words', () => {
    const text = '吾輩は猫である。名前はまだ無い。'
    const words = rsvpWords(text, 'ja')
    expect(words.length).toBeGreaterThan(4)
    expect(texts(words).join('')).toBe(text)
    expect(words.at(-1)?.text.endsWith('。')).toBe(true)
    expect(words.find((w) => w.text.endsWith('。'))?.weight).toBe(2)
  })

  it('weighs a sentence’s last word 2, a word before a comma, semicolon or colon 1.5, a long word 1.3', () => {
    const words = rsvpWords('Self-reliance, said he; understanding comes: slowly. End', 'en')
    expect(words.map((w) => [w.text, w.weight])).toEqual([
      ['Self-reliance,', 1.5],
      ['said', 1],
      ['he;', 1.5],
      ['understanding', 1.3],
      ['comes:', 1.5],
      ['slowly.', 2],
      ['End', 2],
    ])
  })

  it('keeps a dash between spaces on the word before it, as a pause', () => {
    const words = rsvpWords('He paused — then went on.', 'en')
    expect(texts(words)).toEqual(['He', 'paused —', 'then', 'went', 'on.'])
    expect(words[1]?.weight).toBe(1.5)
  })

  it('opens a word at an opening bracket or quote that touches the word before, as in Japanese', () => {
    const words = rsvpWords('彼は「こんにちは」と言った。', 'ja')
    expect(texts(words).join('')).toBe('彼は「こんにちは」と言った。')
    expect(texts(words).some((word) => word.endsWith('「'))).toBe(false)
    expect(texts(words)).toContain('「こんにちは」')
  })

  it('finds no words in a text of only spaces and marks', () => {
    expect(rsvpWords('  — … ', 'en')).toEqual([])
  })
})

describe('rsvpPage', () => {
  it('reads each block apart, so a paragraph’s end is a sentence’s end even with no space before the next', () => {
    const text = 'The first paragraph endsThe second begins.'
    const { words, sentences } = rsvpPage(text, 'en', [24])
    expect(texts(words)).toEqual(['The', 'first', 'paragraph', 'ends', 'The', 'second', 'begins.'])
    expect(words[3]).toMatchObject({ start: 20, end: 24, weight: 2 })
    expect(words[4]).toMatchObject({ start: 24, end: 27 })
    expect(sentences).toEqual([
      [0, 24],
      [24, 42],
    ])
  })

  it('splits words at a word break without ending a sentence there, as at a footnote marker', () => {
    const text = 'A word1 and more.'
    const { words, sentences } = rsvpPage(text, 'en', [], [6, 7])
    expect(texts(words)).toEqual(['A', 'word', '1', 'and', 'more.'])
    expect(words.map((w) => w.weight)).toEqual([1, 1, 1, 1, 2])
    expect(sentences).toEqual([[0, 17]])
  })

  it('reads a page of one block whole', () => {
    const text = 'One mind. Two minds.'
    expect(rsvpPage(text, 'en', []).sentences).toEqual(sentenceSpans(text, 'en'))
  })
})

describe('wordMs', () => {
  it('shows a word for 60000 / wpm ms, times its weight', () => {
    expect(wordMs({ start: 0, end: 3, text: 'one', weight: 1 }, 300)).toBe(200)
    expect(wordMs({ start: 0, end: 4, text: 'one.', weight: 2 }, 300)).toBe(400)
    expect(wordMs({ start: 0, end: 4, text: 'one,', weight: 1.5 }, 600)).toBe(150)
  })
})

describe('wordIndexAt', () => {
  const words = rsvpWords('One mind. Two minds.', 'en')

  it('finds the word holding an offset, or the next one after a space', () => {
    expect(wordIndexAt(words, 0)).toBe(0)
    expect(wordIndexAt(words, 5)).toBe(1)
    expect(wordIndexAt(words, 9)).toBe(2)
    expect(wordIndexAt(words, 10)).toBe(2)
  })

  it('keeps to the last word past the end, and answers -1 with no words', () => {
    expect(wordIndexAt(words, 400)).toBe(3)
    expect(wordIndexAt([], 0)).toBe(-1)
  })
})

describe('sentenceWord', () => {
  const text = 'One mind. Two minds here. Three.'
  const words = rsvpWords(text, 'en')
  const sentences = sentenceSpans(text, 'en')

  it('goes to the next sentence’s first word', () => {
    expect(texts(words)[sentenceWord(words, 0, 1, sentences)]).toBe('Two')
    expect(texts(words)[sentenceWord(words, 3, 1, sentences)]).toBe('Three.')
  })

  it('goes back to the sentence before’s first word', () => {
    expect(texts(words)[sentenceWord(words, 5, -1, sentences)]).toBe('Two')
    expect(texts(words)[sentenceWord(words, 4, -1, sentences)]).toBe('One')
  })

  it('stays at the first and last words at the ends', () => {
    expect(sentenceWord(words, 1, -1, sentences)).toBe(0)
    expect(sentenceWord(words, 5, 1, sentences)).toBe(5)
  })
})

describe('speed reading’s pace', () => {
  it('is kept under its own key, and starts at 300', () => {
    expect(SPEED_READING_KEY).toBe('speed-reading-wpm')
    expect(speedReadingPace(null)).toBe(300)
    expect(speedReadingPace('fast')).toBe(300)
  })

  it('starts from the saved pace, on a step of 25 from 100 to 1000', () => {
    expect(speedReadingPace('450')).toBe(450)
    expect(speedReadingPace('460')).toBe(450)
    expect(speedReadingPace('20')).toBe(100)
    expect(speedReadingPace('3000')).toBe(1000)
  })

  it('steps by 25, within 100 and 1000', () => {
    expect(stepSpeedPace(300, 1)).toBe(325)
    expect(stepSpeedPace(300, -1)).toBe(275)
    expect(stepSpeedPace(100, -1)).toBe(100)
    expect(stepSpeedPace(1000, 1)).toBe(1000)
  })
})
