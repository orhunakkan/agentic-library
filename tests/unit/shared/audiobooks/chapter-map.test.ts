import { describe, expect, it } from 'vitest'
import { autoMap, backMatterFrom, parseChapterMap, sureMatches, textFor } from '~/shared/audiobooks/chapter-map'
import { PART_MS } from '~/shared/audiobooks/limits'

const MIN = 60_000
const audio = (...titles: string[]) => titles.map((title) => ({ title, durationMs: 20 * MIN }))
const text = (...titles: string[]) => titles.map((title) => ({ title, pageCount: 10 }))

describe('autoMap', () => {
  it('maps one to one when every title matches', () => {
    expect(
      autoMap(audio('Chapter 1', 'Chapter 2', 'Chapter 3'), text('Chapter One', 'Chapter Two', 'Chapter Three')),
    ).toEqual([0, 1, 2])
  })

  it('maps one to one by order when no title matches and the counts are equal', () => {
    expect(
      autoMap(audio('Track A', 'Track B', 'Track C'), text('Loomings', 'The Carpet-Bag', 'The Spouter-Inn')),
    ).toEqual([0, 1, 2])
  })

  it('maps credits before and after to nothing', () => {
    expect(
      autoMap(
        audio('Opening Credits', 'Introduction by the Narrator', 'Chapter 1', 'Chapter 2', 'End Credits'),
        text('Chapter 1', 'Chapter 2'),
      ),
    ).toEqual([null, null, 0, 1, null])
  })

  it('maps credits to nothing when no title matches, and the rest one to one when their counts are equal', () => {
    expect(
      autoMap(audio('Credits', 'First', 'Second', 'About this recording'), text('Loomings', 'The Carpet-Bag')),
    ).toEqual([null, 0, 1, null])
  })

  it('spreads one M4B split into hour-long "Part 1…n" across the chapters each part is mostly in', () => {
    const parts = [PART_MS, PART_MS, PART_MS, 30 * MIN].map((durationMs, i) => ({ title: `Part ${i + 1}`, durationMs }))
    const chapters = text(
      'Chapter 1',
      'Chapter 2',
      'Chapter 3',
      'Chapter 4',
      'Chapter 5',
      'Chapter 6',
      'Chapter 7',
      'Chapter 8',
    )
    /** Midpoints at 30, 90, 150 and 195 of 210 minutes fall on pages 11, 34, 57 and 74 of 80. */
    expect(autoMap(parts, chapters)).toEqual([1, 3, 5, 7])
  })

  it('never anchors hour-long parts to an ebook’s own parts', () => {
    const parts = [PART_MS, PART_MS, PART_MS, 30 * MIN].map((durationMs, i) => ({ title: `Part ${i + 1}`, durationMs }))
    const chapters = text(
      'Part One',
      'Part Two',
      'Part Three',
      'Part Four',
      'Part Five',
      'Part Six',
      'Part Seven',
      'Part Eight',
    )
    expect(autoMap(parts, chapters)).toEqual([1, 3, 5, 7])
  })

  it('anchors an ebook’s parts to an audiobook’s marked parts', () => {
    expect(autoMap(audio('Part 1: Youth', 'Part 2: Age'), text('Preface', 'Part I. Youth', 'Part II. Age'))).toEqual([
      1, 2,
    ])
  })

  it('matches an MP3 per chapter numbered "01 - …" by its title', () => {
    expect(
      autoMap(
        audio('01 - Down the Rabbit-Hole', '02 - The Pool of Tears', '03 - A Caucus-Race and a Long Tale'),
        text(
          'Chapter I. Down the Rabbit-Hole',
          'Chapter II. The Pool of Tears',
          'Chapter III. A Caucus-Race and a Long Tale',
        ),
      ),
    ).toEqual([0, 1, 2])
  })

  it('reads the chapter number after an MP3’s track number, not the track number', () => {
    expect(
      autoMap(audio('01 - Opening Credits', '02 - Chapter 1', '03 - Chapter 2'), text('Chapter One', 'Chapter Two')),
    ).toEqual([null, 0, 1])
  })

  it('matches numbers written as words, roman numerals or digits', () => {
    expect(
      autoMap(
        audio('Chapter Twenty-One', 'Chapter XIV', 'Chapter 3'),
        text('Chapter 21', 'Chapter Fourteen', 'Chapter III'),
      ),
    ).toEqual([0, 1, 2])
  })

  it('reads "One Hundred and Two" as one number', () => {
    expect(autoMap(audio('Chapter One Hundred and Two'), text('Chapter 101', 'Chapter 102'))).toEqual([1])
  })

  it('reads a chapter number only up to the punctuation after it', () => {
    const chapters = text('Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5: One Last Time', 'Chapter 6')
    expect(autoMap(audio('Chapter Five: One Last Time'), chapters)).toEqual([4])
    expect(autoMap(audio('Chapter One: Hundred Acre Wood'), text('Chapter 1', 'Chapter 100'))).toEqual([0])
  })

  it('never adds up number words that don’t make one number', () => {
    expect(
      autoMap(
        audio(
          'Opening Credits',
          'Chapter 1',
          'Chapter 2',
          'Chapter 3',
          'Chapter 4',
          'Chapter 5',
          'Chapter 6',
          'End Credits',
        ),
        text(
          'Copyright',
          'Chapter One: Two Strangers',
          'Chapter Two',
          'Chapter Three',
          'Chapter Four: One Night',
          'Chapter Five',
          'Chapter Six',
        ),
      ),
    ).toEqual([null, 1, 2, 3, 4, 5, 6, null])
    expect(autoMap(audio('Chapter Five One'), text('Chapter 5', 'Chapter 6'))).toEqual([0])
  })

  it('keeps a leading number word that isn’t set off as part of the name', () => {
    /** "One Fine Day" names a chapter rather than numbering it, so it is filled: page 15 of the 30-page prologue. */
    expect(
      autoMap(audio('One Fine Day', 'Chapter 2'), [
        { title: 'Prologue', pageCount: 30 },
        { title: 'Chapter 1', pageCount: 10 },
        { title: 'Chapter 2', pageCount: 10 },
      ]),
    ).toEqual([0, 2])
  })

  it('skips an ebook’s front matter', () => {
    expect(
      autoMap(
        audio('Chapter 1', 'Chapter 2', 'Chapter 3'),
        text('Cover', 'Title Page', 'Contents', 'Chapter 1', 'Chapter 2', 'Chapter 3'),
      ),
    ).toEqual([3, 4, 5])
  })

  it('maps two audio chapters to one text chapter', () => {
    expect(
      autoMap(audio('Chapter 1', 'Chapter 2', 'Chapter 2 (continued)', 'Chapter 3'), text('One', 'Two', 'Three')),
    ).toEqual([0, 1, 1, 2])
  })

  it('fills an unmatched audio chapter between two anchors by its share of the way', () => {
    /** The middle chapter runs from 20 to 40 of the 40 minutes between the anchors: its midpoint is page 7.5 of 10. */
    expect(autoMap(audio('Chapter 1', 'Track 5', 'Chapter 2'), text('Chapter 1', 'Chapter 2'))).toEqual([0, 0, 1])
  })

  it('drops an out-of-order anchor and fills it between its neighbours', () => {
    expect(
      autoMap(
        audio('Chapter 1', 'Chapter 2', 'Chapter 6', 'Chapter 3', 'Chapter 4', 'Chapter 5'),
        text('Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Chapter 5', 'Chapter 6'),
      ),
    ).toEqual([0, 1, 1, 2, 3, 4])
  })

  it('maps by share of the way through when no title matches and the counts differ', () => {
    /** Midpoints at 1/6, 1/2 and 5/6 of the audio fall on pages 5, 15 and 25 of 30. */
    expect(
      autoMap(audio('A', 'B', 'C'), [
        { title: 'Loomings', pageCount: 15 },
        { title: 'The Carpet-Bag', pageCount: 15 },
      ]),
    ).toEqual([0, 1, 1])
  })

  it('maps nothing when the ebook has no chapters', () => {
    expect(autoMap(audio('Chapter 1'), [])).toEqual([null])
  })
})

describe('parseChapterMap', () => {
  it('takes one entry per audio chapter, each null or a text chapter index', () => {
    expect(parseChapterMap([0, null, 2], 3, 3)).toEqual([0, null, 2])
  })

  it.each([
    ['too few entries', [0, 1], 3, 3],
    ['too many entries', [0, 1, 2, 2], 3, 3],
    ['an index past the last text chapter', [0, 1, 3], 3, 3],
    ['a negative index', [-1, 1, 2], 3, 3],
    ['a fraction', [0, 1.5, 2], 3, 3],
    ['a string', [0, '1', 2], 3, 3],
    ['not an array', { 0: 0 }, 1, 3],
  ])('refuses %s', (_, value, audioCount, textCount) => {
    expect(parseChapterMap(value, audioCount, textCount)).toBeNull()
  })
})

describe('textFor', () => {
  const map = [null, 0, 1, 1, null]

  it('names the text chapter an audio chapter position is read in', () => {
    expect(textFor(map, 1)).toBeNull()
    expect(textFor(map, 3)).toBe(1)
    expect(textFor(map, 9)).toBeNull()
  })
})

describe('backMatterFrom', () => {
  it('finds where the chapters a narrator leaves out begin, at the end of the book alone', () => {
    expect(backMatterFrom(text('Notes', 'Chapter 1', 'Chapter 2', 'Notes', 'Select Bibliography', 'Index'))).toBe(3)
    expect(backMatterFrom(text('Chapter 1', 'Acknowledgements', 'About the Author'))).toBe(1)
    expect(backMatterFrom(text('Chapter 1', 'Index', 'Epilogue'))).toBe(3)
    expect(backMatterFrom(text('Index'))).toBe(1)
  })
})

describe('sureMatches', () => {
  const text = ['Contents', 'The Arrival', 'The Storm', 'After'].map((title) => ({ title, pageCount: 4 }))
  const audioOf = (...titles: string[]) => titles.map((title) => ({ title, durationMs: 600_000 }))
  const sure = (audio: ReturnType<typeof audioOf>, map = autoMap(audio, text), fromClips = false) =>
    sureMatches(audio, text, map, fromClips)

  it('is sure of chapters matched by title, and not of those shared out between them', () => {
    expect(sure(audioOf('The Arrival', 'Side two', 'After'))).toEqual([true, false, true])
    expect(sure(audioOf('One', 'Two', 'Three', 'Four'))).toEqual([false, false, false, false])
  })

  it('is sure of what the reader matched themselves, but not of what clips matched', () => {
    const audio = audioOf('Side one', 'Side two')
    const [first, second] = autoMap(audio, text)
    const own = [(first as number) + 1, second as number]
    expect(sure(audio, own)).toEqual([true, false])
    expect(sure(audio, own, true)).toEqual([false, false])
    expect(sure(audio, [null, null])).toEqual([false, false])
  })

  it('is never sure of the hours an audiobook without chapter marks is cut into', () => {
    const hours = [1, 2].map((n) => ({ title: `Part ${n}`, durationMs: PART_MS }))
    expect(sureMatches(hours, text, [1, 2])).toEqual([false, false])
  })
})
