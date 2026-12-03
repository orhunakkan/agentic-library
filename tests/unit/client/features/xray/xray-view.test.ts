import { describe, expect, it } from 'vitest'
import { chaptersLabel, groupEntries, latestNote, xrayProblemText } from '~/client/features/xray/xray-view'
import type { XrayEntry } from '~/shared/xray/contract'

const entry = (name: string, kind: XrayEntry['kind'], aliases: string[] = [], notes = ['A note.']): XrayEntry => ({
  name,
  kind,
  aliases,
  firstChapter: 0,
  notes: notes.map((note, chapter) => ({ chapter, chapterTitle: `Chapter ${chapter + 1}`, note })),
})

const ENTRIES = [
  entry('Elizabeth Bennet', 'person', ['Lizzy']),
  entry('Mr. Darcy', 'person', ['Darcy']),
  entry('Netherfield', 'place'),
  entry('entail', 'term'),
]

describe('groupEntries', () => {
  it('groups people, places and terms, in that order, leaving out an empty group', () => {
    expect(groupEntries(ENTRIES, '').map((g) => [g.kind, g.title, g.entries.map((e) => e.name)])).toEqual([
      ['person', 'People', ['Elizabeth Bennet', 'Mr. Darcy']],
      ['place', 'Places', ['Netherfield']],
      ['term', 'Terms', ['entail']],
    ])
    expect(groupEntries([ENTRIES[3] as XrayEntry], '').map((g) => g.kind)).toEqual(['term'])
  })

  it('filters by name or alias, case and accents folded', () => {
    expect(groupEntries(ENTRIES, 'lízzy').flatMap((g) => g.entries.map((e) => e.name))).toEqual(['Elizabeth Bennet'])
    expect(groupEntries(ENTRIES, '  NETHER ').flatMap((g) => g.entries.map((e) => e.name))).toEqual(['Netherfield'])
    expect(groupEntries(ENTRIES, 'nobody')).toEqual([])
  })
})

describe('latestNote', () => {
  it('is the note from the latest chapter', () => {
    expect(latestNote(entry('Jane', 'person', [], ['Ill.', 'Better.']))).toEqual({
      chapter: 1,
      chapterTitle: 'Chapter 2',
      note: 'Better.',
    })
  })
})

describe('chaptersLabel', () => {
  it('names one chapter, or the first and last of several, counted from 1', () => {
    expect(chaptersLabel([2])).toBe('Add chapter 3')
    expect(chaptersLabel([2, 3, 4])).toBe('Add chapters 3–5')
    expect(chaptersLabel([1, 4])).toBe('Add chapters 2–5')
  })
})

describe('xrayProblemText', () => {
  it('names the provider where the problem is theirs, as Ask does', () => {
    expect(xrayProblemText('key_rejected', 'anthropic')).toBe(
      'Anthropic rejected your API key. Update it on the API keys page.',
    )
    expect(xrayProblemText('billing', 'openai')).toMatch(/^OpenAI couldn’t bill your account/)
    expect(xrayProblemText('busy', 'compatible')).toBe('Your endpoint is busy. Try again in a moment.')
  })

  it('says when to try again after the hourly limit', () => {
    expect(xrayProblemText('rate', 'anthropic', '2026-12-03T16:05:00Z')).toMatch(/this hour\. Try again at .+\.$/)
    expect(xrayProblemText('rate', 'anthropic')).toMatch(/this hour\.$/)
  })

  it('has a sentence for every other problem', () => {
    for (const problem of [
      'signed_out',
      'not_found',
      'invalid',
      'no_key',
      'too_long',
      'bad_format',
      'unreachable',
      'failed',
      'offline',
      'stopped',
    ] as const)
      expect(xrayProblemText(problem, 'anthropic')).toMatch(/\.$/)
    expect(xrayProblemText('no_key', 'openai')).toContain('OpenAI')
    expect(xrayProblemText('no_key', 'compatible')).toContain('endpoint')
  })
})
