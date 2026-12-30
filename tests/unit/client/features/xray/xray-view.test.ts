import { describe, expect, it } from 'vitest'
import { chaptersLabel, entryText, groupEntries, latestNote, xrayProblemText } from '~/client/features/xray/xray-view'
import type { XrayEntry } from '~/shared/xray/contract'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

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

describe('entryText', () => {
  it('has the name with its other names, then each chapter’s note', () => {
    expect(entryText(entry('Mr. Darcy', 'person', ['Darcy', 'Fitzwilliam'], ['Proud.', 'Watches.']))).toBe(
      'Mr. Darcy (Darcy, Fitzwilliam)\n\nProud.\n\nWatches.',
    )
    expect(entryText(entry('entail', 'term'))).toBe('entail\n\nA note.')
  })
})

describe('groupEntries', () => {
  it('groups people, places and terms, in that order, leaving out an empty group', () => {
    expect(groupEntries(ENTRIES, '').map((g) => [g.kind, english._(g.title), g.entries.map((e) => e.name)])).toEqual([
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
    expect(english._(chaptersLabel([2]))).toBe('Add chapter 3')
    expect(english._(chaptersLabel([2, 3, 4]))).toBe('Add chapters 3–5')
    expect(english._(chaptersLabel([1, 4]))).toBe('Add chapters 2–5')
  })
})

describe('xrayProblemText', () => {
  it('names the provider where the problem is theirs, as Ask does', () => {
    expect(english._(xrayProblemText('key_rejected', 'anthropic'))).toBe(
      'Anthropic rejected your API key. Update it on the API keys page.',
    )
    expect(english._(xrayProblemText('billing', 'openai'))).toMatch(/^OpenAI couldn’t bill your account/)
    expect(english._(xrayProblemText('billing', 'gemini'))).toMatch(/^Gemini couldn’t bill your account/)
    expect(english._(xrayProblemText('busy', 'compatible'))).toBe('Your endpoint is busy. Try again in a moment.')
  })

  it('says when to try again after the hourly limit', () => {
    expect(english._(xrayProblemText('rate', 'anthropic', '2026-12-03T16:05:00Z'))).toMatch(
      /this hour\. Try again at .+\.$/,
    )
    expect(english._(xrayProblemText('rate', 'anthropic'))).toMatch(/this hour\.$/)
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
      expect(english._(xrayProblemText(problem, 'anthropic'))).toMatch(/\.$/)
    expect(english._(xrayProblemText('no_key', 'openai'))).toContain('OpenAI')
    expect(english._(xrayProblemText('no_key', 'gemini'))).toContain('Gemini')
    expect(english._(xrayProblemText('no_key', 'compatible'))).toContain('endpoint')
  })

  it('writes the time to try again as the page’s locale writes it', () => {
    const at = new Date(2026, 11, 3, 16, 5).toISOString()
    expect(english._(xrayProblemText('rate', 'anthropic', at))).toBe(
      'You’ve built a lot of X-Ray this hour. Try again at 16:05.',
    )
    const time = new Date(at).toLocaleTimeString('en-XA', { hour: '2-digit', minute: '2-digit' })
    expect(pseudo._(xrayProblemText('rate', 'anthropic', at, 'en-XA'))).toContain(time)
  })

  it('leaves no English in the pseudo-locale', () => {
    const texts = [
      ...(
        [
          'signed_out',
          'not_found',
          'invalid',
          'rate',
          'too_long',
          'bad_format',
          'failed',
          'offline',
          'stopped',
        ] as const
      ).map((problem) => pseudo._(xrayProblemText(problem, 'anthropic'))),
      ...(['anthropic', 'openai', 'gemini', 'compatible'] as const).map((provider) =>
        pseudo._(xrayProblemText('no_key', provider)),
      ),
      pseudo._(chaptersLabel([2])),
      pseudo._(chaptersLabel([2, 4])),
      ...groupEntries(ENTRIES, '').map((group) => pseudo._(group.title)),
    ]
    expect(untranslatedWords(texts, ['Anthropic', 'OpenAI', 'Gemini'])).toEqual([])
  })
})
