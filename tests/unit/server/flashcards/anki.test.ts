import { describe, expect, it } from 'vitest'
import { toAnkiText } from '~/server/flashcards/anki'
import { citationMarker } from '~/shared/ask/events'

const HEADER = ['#separator:tab', '#html:false', '#notetype:Basic', '#deck column:3', '#tags column:4']

describe('toAnkiText', () => {
  it('starts with Anki’s header lines, then one line per card with its deck and tag', () => {
    const text = toAnkiText([
      {
        title: 'Walden',
        cards: [
          { front: 'Who wrote Walden?', back: 'Thoreau' },
          { front: 'Where is Walden Pond?', back: 'Concord' },
        ],
      },
      { title: 'Pride and Prejudice', cards: [{ front: 'Who is Mr. Darcy?', back: 'A proud gentleman.' }] },
    ])
    expect(text).toBe(
      [
        ...HEADER,
        'Who wrote Walden?\tThoreau\tFolio::Walden\tfolio',
        'Where is Walden Pond?\tConcord\tFolio::Walden\tfolio',
        'Who is Mr. Darcy?\tA proud gentleman.\tFolio::Pride and Prejudice\tfolio',
        '',
      ].join('\n'),
    )
  })

  it('is the header alone with no cards', () => {
    expect(toAnkiText([])).toBe([...HEADER, ''].join('\n'))
    expect(toAnkiText([{ title: 'Walden', cards: [] }])).toBe([...HEADER, ''].join('\n'))
  })

  it('quotes a field with a tab, a line break or a double quote, doubling its quotes', () => {
    const text = toAnkiText([
      {
        title: 'Essays',
        cards: [
          { front: 'Say "hello"', back: 'One\nTwo' },
          { front: 'A\ttab', back: 'Back\r\nwith CRLF' },
        ],
      },
    ])
    expect(text.split('\n').slice(HEADER.length, -1).join('\n')).toBe(
      ['"Say ""hello"""\t"One\nTwo"\tFolio::Essays\tfolio', '"A\ttab"\t"Back\r\nwith CRLF"\tFolio::Essays\tfolio'].join(
        '\n',
      ),
    )
  })

  it('quotes a field that starts with #, which Anki would read as a comment line and skip', () => {
    const [line] = toAnkiText([{ title: 'C', cards: [{ front: '#include does what?', back: '# of files: one' }] }])
      .split('\n')
      .slice(HEADER.length)
    expect(line).toBe('"#include does what?"\t"# of files: one"\tFolio::C\tfolio')
  })

  it('leaves plain fields, even with commas, colons and semicolons, unquoted', () => {
    const [line] = toAnkiText([{ title: 'Essays', cards: [{ front: 'Why, then?', back: 'Because: reasons; more' }] }])
      .split('\n')
      .slice(HEADER.length)
    expect(line).toBe('Why, then?\tBecause: reasons; more\tFolio::Essays\tfolio')
  })

  it('quotes a book title that needs it, and keeps its colons from making sub-decks', () => {
    const [quoted, nested] = toAnkiText([
      { title: 'The "Best" Essays', cards: [{ front: 'f', back: 'b' }] },
      { title: 'Star Wars:: A New Hope', cards: [{ front: 'f', back: 'b' }] },
    ])
      .split('\n')
      .slice(HEADER.length)
    expect(quoted).toBe('f\tb\t"Folio::The ""Best"" Essays"\tfolio')
    expect(nested).toBe('f\tb\tFolio::Star Wars: A New Hope\tfolio')
  })

  it('leaves the citation markers out of the back', () => {
    const [line] = toAnkiText([
      { title: 'Walden', cards: [{ front: 'Who?', back: `Thoreau.${citationMarker(0)}${citationMarker(12)}` }] },
    ])
      .split('\n')
      .slice(HEADER.length)
    expect(line).toBe('Who?\tThoreau.\tFolio::Walden\tfolio')
  })
})
