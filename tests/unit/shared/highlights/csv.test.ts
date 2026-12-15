import { describe, expect, it } from 'vitest'
import { toCsv } from '~/shared/highlights/csv.ts'
import type { HighlightPlace, HighlightView } from '~/shared/highlights/group.ts'
import type { ExportAllBook } from '~/shared/highlights/markdown.ts'

const origin = 'https://agenticlibrary.app'
const now = new Date('2026-11-04T23:30:00.000Z')

const place = (chapterIndex: number, position: number): HighlightPlace => ({
  chapterIndex,
  chapterTitle: `Chapter ${chapterIndex + 1}`,
  chapter: `chapter-${chapterIndex + 1}`,
  page: 2,
  pageHref: `/read/pride-and-prejudice/chapter-${chapterIndex + 1}/2`,
  href: `/read/pride-and-prejudice/chapter-${chapterIndex + 1}/2#highlight-h${position}`,
  label: `Ch. ${chapterIndex + 1} · p. 2`,
  position,
  start: 0,
  end: 1,
})

const highlight = (over: Partial<HighlightView> = {}): HighlightView => ({
  id: 'h1',
  color: 'yellow',
  style: 'fill',
  note: null,
  tags: [],
  text: 'A passage.',
  status: 'ok',
  place: place(2, 1),
  createdAt: '2026-11-04T10:00:00.000Z',
  updatedAt: '2026-11-04T11:00:00.000Z',
  ...over,
})

const pride = (highlights: HighlightView[]): ExportAllBook => ({
  slug: 'pride-and-prejudice',
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  removed: false,
  highlights,
})

/** The rows after the byte order mark, split on CRLF, without the empty string after the last one. */
const rows = (csv: string) => csv.slice(1).split('\r\n').slice(0, -1)

describe('toCsv', () => {
  it('starts with a byte order mark and a header row, and ends every row with CRLF', () => {
    const csv = toCsv([pride([highlight()])], { origin, now })
    expect(
      csv.startsWith('\uFEFF"book_title","author","chapter","location","text","note","tags","color","style",'),
    ).toBe(true)
    expect(csv.endsWith('\r\n')).toBe(true)
    expect(rows(csv)).toEqual([
      '"book_title","author","chapter","location","text","note","tags","color","style","created_at","updated_at","url","book"',
      '"Pride and Prejudice","Jane Austen","Chapter 3","Ch. 3 · p. 2","A passage.","","","yellow","fill","2026-11-04T10:00:00.000Z","2026-11-04T11:00:00.000Z","https://agenticlibrary.app/read/pride-and-prejudice/chapter-3/2#highlight-h1","pride-and-prejudice"',
    ])
  })

  it('quotes every field, doubles quotes, and keeps commas and line breaks inside a note', () => {
    const csv = toCsv([pride([highlight({ note: 'She said, "No."\nThen left.', tags: ['quotes', 'café'] })])], {
      origin,
      now,
    })
    expect(csv).toContain(',"A passage.","She said, ""No.""\nThen left.","quotes café","yellow","fill",')
  })

  it('puts an apostrophe before a field a spreadsheet would run as a formula', () => {
    const notes = ['=1+2', '+1', '-1', '@SUM(A1)', '\tx', '\rx']
    const csv = toCsv([pride(notes.map((note, i) => highlight({ id: `h${i}`, note })))], { origin, now })
    for (const note of notes) expect(csv).toContain(`,"'${note}",`)
    expect(toCsv([pride([highlight({ text: '=HYPERLINK("x")' })])], { origin, now })).toContain(
      ',"\'=HYPERLINK(""x"")",',
    )
    expect(toCsv([pride([highlight({ note: 'a=1' })])], { origin, now })).toContain(',"a=1",')
  })

  it('leaves chapter, location and url empty for a passage no longer found', () => {
    const csv = toCsv([pride([highlight({ status: 'missing', place: null })])], { origin, now })
    expect(rows(csv)[1]).toBe(
      '"Pride and Prejudice","Jane Austen","","","A passage.","","","yellow","fill","2026-11-04T10:00:00.000Z","2026-11-04T11:00:00.000Z","","pride-and-prejudice"',
    )
  })

  it('says how each highlight is drawn, right after its colour', () => {
    const csv = toCsv([pride([highlight({ color: 'pink', style: 'strikethrough' })])], { origin, now })
    expect(rows(csv)[1]).toContain(',"pink","strikethrough","2026-11-04T10:00:00.000Z",')
  })

  it('lists highlights in reading order, and books in title order with removed books last', () => {
    const later = highlight({ id: 'later', text: 'Later.', place: place(4, 9) })
    const earlier = highlight({ id: 'earlier', text: 'Earlier.', place: place(1, 2) })
    const csv = toCsv(
      [
        {
          slug: 'gone',
          title: 'A book no longer in the library',
          author: '',
          removed: true,
          highlights: [highlight()],
        },
        pride([later, earlier]),
        { slug: 'emma', title: 'Emma', author: 'Jane Austen', removed: false, highlights: [highlight()] },
      ],
      { origin, now },
    )
    expect(rows(csv).map((row) => row.split('","').slice(0, 5).join('|'))).toEqual([
      '"book_title|author|chapter|location|text',
      '"Emma|Jane Austen|Chapter 3|Ch. 3 · p. 2|A passage.',
      '"Pride and Prejudice|Jane Austen|Chapter 2|Ch. 2 · p. 2|Earlier.',
      '"Pride and Prejudice|Jane Austen|Chapter 5|Ch. 5 · p. 2|Later.',
      '"A book no longer in the library||Chapter 3|Ch. 3 · p. 2|A passage.',
    ])
  })

  it('adds a citation column only when a style is chosen, empty for a removed book', () => {
    const books: ExportAllBook[] = [
      pride([highlight()]),
      { slug: 'gone', title: 'A book no longer in the library', author: '', removed: true, highlights: [highlight()] },
    ]
    expect(rows(toCsv(books, { origin, now }))[0]).not.toContain('citation')
    const cited = rows(toCsv(books, { origin, now, cite: 'apa' }))
    expect(cited[0]).toMatch(/,"book","citation"$/)
    expect(cited[1]).toMatch(/,"pride-and-prejudice","Austen, J\. \(n\.d\.\)\. Pride and Prejudice\. Chapter 3\."$/)
    expect(cited[2]).toMatch(/,"gone",""$/)
  })

  it('is a header row alone when there are no highlights', () => {
    expect(rows(toCsv([], { origin, now }))).toHaveLength(1)
  })
})
