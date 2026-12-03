import { describe, expect, it } from 'vitest'
import { knownNames, mergeChapters, namesWithin } from '~/server/xray/merge'
import type { XrayChapterEntry, XrayKind } from '~/shared/xray/contract'
import { KNOWN_NAMES_MAX } from '~/shared/xray/limits'

const entry = (name: string, kind: XrayKind, note: string, aliases: string[] = []): XrayChapterEntry => ({
  name,
  kind,
  aliases,
  note,
})

describe('mergeChapters', () => {
  it('joins entries with the same name across chapters, case folded, with each chapter’s note in order', () => {
    const merged = mergeChapters([
      { chapterIndex: 2, chapterTitle: 'Chapter 3', entries: [entry('mr. darcy', 'person', 'Dances with Elizabeth.')] },
      { chapterIndex: 0, chapterTitle: 'Chapter 1', entries: [entry('Mr. Darcy', 'person', 'Arrives proud.')] },
    ])
    expect(merged).toEqual([
      {
        name: 'Mr. Darcy',
        kind: 'person',
        aliases: [],
        firstChapter: 0,
        notes: [
          { chapter: 0, chapterTitle: 'Chapter 1', note: 'Arrives proud.' },
          { chapter: 2, chapterTitle: 'Chapter 3', note: 'Dances with Elizabeth.' },
        ],
      },
    ])
  })

  it('joins two entries when a later name is an earlier alias, and unions their aliases', () => {
    const merged = mergeChapters([
      {
        chapterIndex: 0,
        chapterTitle: 'One',
        entries: [entry('Elizabeth Bennet', 'person', 'A daughter.', ['Lizzy'])],
      },
      { chapterIndex: 1, chapterTitle: 'Two', entries: [entry('LIZZY', 'person', 'Laughs at Darcy.', ['Eliza'])] },
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0]?.name).toBe('Elizabeth Bennet')
    expect(merged[0]?.aliases).toEqual(['Lizzy', 'Eliza'])
    expect(merged[0]?.notes.map((n) => n.note)).toEqual(['A daughter.', 'Laughs at Darcy.'])
  })

  it('joins an entry whose alias is an earlier name, and keeps the later name as an alias', () => {
    const merged = mergeChapters([
      { chapterIndex: 0, chapterTitle: 'One', entries: [entry('Lizzy', 'person', 'A daughter.')] },
      {
        chapterIndex: 1,
        chapterTitle: 'Two',
        entries: [entry('Elizabeth Bennet', 'person', 'Walks to Netherfield.', ['Lizzy'])],
      },
    ])
    expect(merged.map((e) => [e.name, e.aliases])).toEqual([['Lizzy', ['Elizabeth Bennet']]])
  })

  it('keeps the first chapter’s kind', () => {
    const merged = mergeChapters([
      { chapterIndex: 0, chapterTitle: 'One', entries: [entry('Pemberley', 'place', 'Darcy’s estate.')] },
      { chapterIndex: 1, chapterTitle: 'Two', entries: [entry('Pemberley', 'term', 'Talked of.')] },
    ])
    expect(merged[0]?.kind).toBe('place')
  })

  it('keeps one note per chapter when two of a chapter’s entries are joined', () => {
    const merged = mergeChapters([
      {
        chapterIndex: 0,
        chapterTitle: 'One',
        entries: [entry('Jane', 'person', 'The eldest.', ['Miss Bennet']), entry('Miss Bennet', 'person', 'Again.')],
      },
    ])
    expect(merged[0]?.notes).toEqual([{ chapter: 0, chapterTitle: 'One', note: 'The eldest.' }])
  })

  it('sorts people, then places, then terms, each by name', () => {
    const merged = mergeChapters([
      {
        chapterIndex: 0,
        chapterTitle: 'One',
        entries: [
          entry('entail', 'term', 'How the estate passes.'),
          entry('Netherfield', 'place', 'Bingley’s house.'),
          entry('Mr. Bingley', 'person', 'Rents Netherfield.'),
          entry('Longbourn', 'place', 'The Bennets’ house.'),
          entry('Charlotte Lucas', 'person', 'Elizabeth’s friend.'),
        ],
      },
    ])
    expect(merged.map((e) => e.name)).toEqual(['Charlotte Lucas', 'Mr. Bingley', 'Longbourn', 'Netherfield', 'entail'])
  })
})

describe('knownNames', () => {
  it('lists names and aliases, the most-noted entries first', () => {
    const merged = mergeChapters([
      { chapterIndex: 0, chapterTitle: 'One', entries: [entry('Kitty', 'person', 'A sister.')] },
      { chapterIndex: 1, chapterTitle: 'Two', entries: [entry('Jane', 'person', 'Ill.', ['Miss Bennet'])] },
      { chapterIndex: 2, chapterTitle: 'Three', entries: [entry('Jane', 'person', 'Better.')] },
    ])
    expect(knownNames(merged)).toEqual(['Jane', 'Miss Bennet', 'Kitty'])
  })

  it('stops at KNOWN_NAMES_MAX', () => {
    const entries = Array.from({ length: KNOWN_NAMES_MAX }, (_, i) =>
      entry(`Name ${i}`, 'term', 'A note.', [`Alias ${i}`]),
    )
    const merged = mergeChapters([{ chapterIndex: 0, chapterTitle: 'One', entries }])
    expect(knownNames(merged)).toHaveLength(KNOWN_NAMES_MAX)
  })
})

describe('namesWithin', () => {
  it('keeps names in order while they and a line break each fit in the characters given', () => {
    expect(namesWithin(['Jane', 'Bingley', 'Kitty'], 13)).toEqual(['Jane', 'Bingley'])
    expect(namesWithin(['Jane', 'Bingley', 'Kitty'], 100)).toEqual(['Jane', 'Bingley', 'Kitty'])
    expect(namesWithin(['Jane'], 3)).toEqual([])
  })
})
