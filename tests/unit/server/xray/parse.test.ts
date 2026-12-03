import { describe, expect, it } from 'vitest'
import { parseChapterEntries } from '~/server/xray/parse'
import { ALIASES_MAX, ENTRIES_PER_CHAPTER_MAX, NAME_MAX, NOTE_MAX } from '~/shared/xray/limits'

const entry = (over: Record<string, unknown> = {}) => ({
  name: 'Elizabeth Bennet',
  kind: 'person',
  aliases: ['Lizzy', 'Eliza'],
  note: 'The second Bennet daughter, who overhears Darcy slight her at the assembly.',
  ...over,
})

describe('parseChapterEntries', () => {
  it('reads a well-formed answer', () => {
    expect(
      parseChapterEntries({ entries: [entry(), entry({ name: 'Netherfield', kind: 'place', aliases: [] })] }),
    ).toEqual([
      {
        name: 'Elizabeth Bennet',
        kind: 'person',
        aliases: ['Lizzy', 'Eliza'],
        note: 'The second Bennet daughter, who overhears Darcy slight her at the assembly.',
      },
      { name: 'Netherfield', kind: 'place', aliases: [], note: entry().note },
    ])
  })

  it.each([
    ['null', null],
    ['a string', 'entries'],
    ['an array', [entry()]],
    ['no entries', { items: [entry()] }],
    ['entries that are not a list', { entries: 'Elizabeth' }],
  ])('answers null for junk JSON: %s', (_, value) => {
    expect(parseChapterEntries(value)).toBeNull()
  })

  it('drops entries of the wrong shape and keeps the rest', () => {
    const parsed = parseChapterEntries({
      entries: [
        null,
        'Darcy',
        entry({ kind: 'animal' }),
        entry({ name: 7 }),
        entry({ aliases: 'Lizzy' }),
        entry({ aliases: ['Lizzy', 3] }),
        entry({ note: null }),
        entry({ name: 'Jane Bennet', aliases: [] }),
      ],
    })
    expect(parsed?.map((e) => e.name)).toEqual(['Jane Bennet'])
  })

  it('trims names, aliases and notes, and folds runs of spaces in a name', () => {
    const [parsed] =
      parseChapterEntries({
        entries: [entry({ name: '  Mr.   Darcy ', aliases: [' Darcy ', '  '], note: ' Proud. ' })],
      }) ?? []
    expect(parsed).toEqual({ name: 'Mr. Darcy', kind: 'person', aliases: ['Darcy'], note: 'Proud.' })
  })

  it('drops an entry with an empty or over-long name', () => {
    const parsed = parseChapterEntries({
      entries: [
        entry({ name: '   ' }),
        entry({ name: 'x'.repeat(NAME_MAX + 1) }),
        entry({ name: 'y'.repeat(NAME_MAX) }),
      ],
    })
    expect(parsed?.map((e) => e.name)).toEqual(['y'.repeat(NAME_MAX)])
  })

  it('cuts an over-long note at a word, with an ellipsis, rather than losing the entry', () => {
    const [parsed] = parseChapterEntries({ entries: [entry({ note: 'word '.repeat(NOTE_MAX) })] }) ?? []
    expect([...(parsed?.note ?? '')].length).toBeLessThanOrEqual(NOTE_MAX)
    expect(parsed?.note).toMatch(/word…$/)
  })

  it('drops over-long aliases, aliases that repeat the name or each other, and keeps at most ALIASES_MAX', () => {
    const aliases = ['ELIZABETH BENNET', 'Lizzy', 'lizzy', 'z'.repeat(NAME_MAX + 1), 'A', 'B', 'C', 'D', 'E', 'F']
    const [parsed] = parseChapterEntries({ entries: [entry({ aliases })] }) ?? []
    expect(parsed?.aliases).toEqual(['Lizzy', 'A', 'B', 'C', 'D'])
    expect(parsed?.aliases).toHaveLength(ALIASES_MAX)
  })

  it('keeps the first of two entries with the same name, case and accents folded, and joins their aliases', () => {
    const parsed = parseChapterEntries({
      entries: [
        entry({ name: 'Rosings', kind: 'place', aliases: ['Rosings Park'], note: 'Lady Catherine’s house.' }),
        entry({ name: 'rosíngs', kind: 'term', aliases: ['the Park'], note: 'Another note.' }),
      ],
    })
    expect(parsed).toEqual([
      { name: 'Rosings', kind: 'place', aliases: ['Rosings Park', 'the Park'], note: 'Lady Catherine’s house.' },
    ])
  })

  it('keeps at most ENTRIES_PER_CHAPTER_MAX entries', () => {
    const many = Array.from({ length: ENTRIES_PER_CHAPTER_MAX + 20 }, (_, i) => entry({ name: `Person ${i}` }))
    const parsed = parseChapterEntries({ entries: many })
    expect(parsed).toHaveLength(ENTRIES_PER_CHAPTER_MAX)
    expect(parsed?.at(-1)?.name).toBe(`Person ${ENTRIES_PER_CHAPTER_MAX - 1}`)
  })

  it('reads an empty list as a chapter with nothing to index', () => {
    expect(parseChapterEntries({ entries: [] })).toEqual([])
  })
})
