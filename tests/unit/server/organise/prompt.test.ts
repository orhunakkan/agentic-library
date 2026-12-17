import { describe, expect, it } from 'vitest'
import { namesText, organiseMessage, readSuggestions } from '~/server/organise/prompt'

describe('organiseMessage', () => {
  it('names the shelves, escaped, and numbers the items from 1', () => {
    expect(organiseMessage('book', ['Tea & Trade', 'History'], ['Title: A', 'Title: B'])).toBe(
      [
        '<shelves>',
        '<name>Tea &amp; Trade</name>',
        '<name>History</name>',
        '</shelves>',
        '<item n="1">',
        'Title: A',
        '</item>',
        '<item n="2">',
        'Title: B',
        '</item>',
        '',
        'Suggest shelves for each of these items.',
      ].join('\n'),
    )
  })

  it('names the tags for highlights, and can name none', () => {
    const message = organiseMessage('highlight', [], ['Passage: A'])
    expect(message).toContain('<tags>\n\n</tags>')
    expect(message).toContain('Suggest tags for each of these items.')
  })

  it('counts the names as long as it writes them', () => {
    const names = ['Tea & Trade', 'History']
    expect(organiseMessage('book', names, []).length - organiseMessage('book', [], []).length).toBe(
      namesText(names).length,
    )
  })
})

describe('readSuggestions', () => {
  it('reads each item’s names by its number, the first answer for a number standing', () => {
    const items = [
      { n: 2, names: ['B'] },
      { n: 1, names: ['A', 7] },
      { n: 2, names: ['C'] },
    ]
    expect(readSuggestions({ items }, 2)).toEqual(
      new Map([
        [2, ['B']],
        [1, ['A', 7]],
      ]),
    )
  })

  it('leaves out an entry of another shape or for no item sent, and takes an empty list', () => {
    const items = [{ n: 0, names: ['X'] }, { n: 3, names: ['X'] }, { n: 1 }, 'x', { n: 1, names: ['A'] }]
    expect(readSuggestions({ items }, 2)).toEqual(new Map([[1, ['A']]]))
    expect(readSuggestions({ items: [] }, 2)).toEqual(new Map())
  })

  it.each([
    [null],
    ['text'],
    [{}],
    [{ items: 'x' }],
    [{ items: [{ about: 'x' }] }],
    [{ items: [{ n: 9, names: [] }] }],
  ])('is null for an answer that isn’t the schema: %j', (value) => {
    expect(readSuggestions(value, 2)).toBeNull()
  })
})
