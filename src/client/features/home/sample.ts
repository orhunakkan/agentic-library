import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

export interface Place {
  chapter: number
  page: number
}

export interface Passage extends Place {
  text: string
}

const at = (chapter: number, page: number, text: string): Passage => ({ chapter, page, text })

/** A page's label as the reader writes it, such as “Ch. 3 · p. 2”. */
export function label(place: Place): MessageDescriptor {
  const { chapter, page } = place
  return msg`Ch. ${chapter} · p. ${page}`
}

export const BOOK_TITLE = 'Pride and Prejudice'
export const BOOK_FILE = 'pride-and-prejudice.epub'
export const CHAPTER_COUNT = 61
/** The book's own title for its first chapter, which the reader preview shows as its heading. */
export const OPENING_CHAPTER = 'Chapter 1'

export const OPENING = [
  at(
    1,
    1,
    'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
  ),
  at(
    1,
    1,
    'However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered as the rightful property of some one or other of their daughters.',
  ),
  at(
    1,
    1,
    '“My dear Mr. Bennet,” said his lady to him one day, “have you heard that Netherfield Park is let at last?”',
  ),
  at(1, 1, 'Mr. Bennet replied that he had not.'),
  at(1, 1, '“But it is,” returned she; “for Mrs. Long has just been here, and she told me all about it.”'),
] as const

export const READER_ASK = {
  question: msg`Why does Mrs. Bennet care who rents Netherfield?`,
  answer: msg`Because the new tenant is single and rich, and she has five daughters to marry. As she tells her husband,`,
  quote: at(1, 1, 'You must know that I am thinking of his marrying one of them.'),
  scope: { chapter: 1, page: 1 },
} as const

/** The read-aloud preview's chapter; its title is the book's own. */
export const READ_ALOUD = { chapter: 3, title: 'Chapter 3', minutesLeft: 11 } as const

export const FEATURE_ASK = {
  scope: { chapter: 4, page: 2 },
  question: msg`Is Mr. Darcy as proud as everyone says?`,
  answer: msg`The room thinks so by the end of his first evening: his manners turn the tide of his popularity, and he is`,
  quote: at(3, 1, 'discovered to be proud, to be above his company, and above being pleased'),
} as const

/** Darcy’s slight at the assembly, highlighted in the Remember preview and the source of its flashcard. */
const TOLERABLE = at(3, 2, 'She is tolerable; but not handsome enough to tempt me')

export const HIGHLIGHTS = {
  count: 12,
  items: [
    {
      passage: OPENING[0],
      color: 'yellow',
      note: msg`The whole plot in one sentence, said with a straight face.`,
    },
    {
      passage: TOLERABLE,
      color: 'pink',
      note: null,
    },
  ],
} as const

export const FLASHCARD = {
  question: msg`Who says Elizabeth is only “tolerable”?`,
  source: TOLERABLE,
} as const
