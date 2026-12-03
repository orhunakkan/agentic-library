import { withoutMarkers } from '~/shared/ask/events'

export interface AnkiBook {
  title: string
  cards: readonly { front: string; back: string }[]
}

/**
 * Anki's "Notes in Plain Text" header: fields split by tabs, taken as plain text (so a line break stays a line break
 * and `<` stays `<`), on the Basic note type, with the deck in column 3 and the tags in column 4. Anki 2.1.54 and later
 * read it through File › Import (https://docs.ankiweb.net/importing/text-files.html#file-headers).
 */
const HEADER = ['#separator:tab', '#html:false', '#notetype:Basic', '#deck column:3', '#tags column:4']

const TAG = 'folio'

/**
 * A field as one column: wrapped in double quotes, with its own quotes doubled, when it holds a tab, a line break or a
 * quote, or starts with `#`, which Anki's reader takes for a comment line and skips.
 */
const field = (text: string) => (/[\t\r\n"]|^#/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)

/** The book's deck, under Folio's. A `::` in the title would make a sub-deck, so it's kept as one colon. */
const deck = (title: string) => `Folio::${title.replace(/:{2,}/g, ':')}`

/** The reader's cards as an Anki import file: one note per card, in a deck per book, tagged `folio`. */
export function toAnkiText(books: readonly AnkiBook[]): string {
  const lines = books.flatMap((book) =>
    book.cards.map((card) => [card.front, withoutMarkers(card.back), deck(book.title), TAG].map(field).join('\t')),
  )
  return `${[...HEADER, ...lines].join('\n')}\n`
}
