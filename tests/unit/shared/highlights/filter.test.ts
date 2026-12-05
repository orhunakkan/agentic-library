import { describe, expect, it } from 'vitest'
import { HIGHLIGHT_QUERY_MAX, isFiltering, matchesHighlight, parseHighlightFilter } from '~/shared/highlights/filter.ts'

describe('parseHighlightFilter', () => {
  it('keeps a trimmed query, cut to the library search’s 120 characters', () => {
    expect(HIGHLIGHT_QUERY_MAX).toBe(120)
    expect(parseHighlightFilter({ q: '  pride  ' })).toEqual({ q: 'pride' })
    expect(parseHighlightFilter({ q: 'x'.repeat(200) }).q).toHaveLength(120)
  })

  it('keeps a query the router read as a number or a boolean, as it reads ?q=1984', () => {
    expect(parseHighlightFilter({ q: 1984 })).toEqual({ q: '1984' })
    expect(parseHighlightFilter({ q: true })).toEqual({ q: 'true' })
  })

  it('keeps a known colour only', () => {
    expect(parseHighlightFilter({ color: 'green' })).toEqual({ color: 'green' })
    expect(parseHighlightFilter({ color: 'purple' })).toEqual({})
    expect(parseHighlightFilter({ color: 'Green' })).toEqual({})
  })

  it('sets noted for noted=1 or noted=true, as a string or as the router parses it', () => {
    for (const noted of ['1', 'true', 1, true]) expect(parseHighlightFilter({ noted })).toEqual({ noted: true })
    for (const noted of ['0', 'false', 0, false, 'yes', '', 2]) expect(parseHighlightFilter({ noted })).toEqual({})
  })

  it('keeps a tag as it is stored: lower case, without a #', () => {
    expect(parseHighlightFilter({ tag: '#Stoicism' })).toEqual({ tag: 'stoicism' })
    expect(parseHighlightFilter({ tag: ' to-research ' })).toEqual({ tag: 'to-research' })
  })

  it('keeps a tag the router read as a boolean or null, as it reads ?tag=true', () => {
    expect(parseHighlightFilter({ tag: true })).toEqual({ tag: 'true' })
    expect(parseHighlightFilter({ tag: false })).toEqual({ tag: 'false' })
    expect(parseHighlightFilter({ tag: null })).toEqual({ tag: 'null' })
  })

  it('drops a tag that can’t be one', () => {
    for (const tag of ['two words', 'a'.repeat(33), '', '1984', 1984, 1e5, ['quotes'], undefined]) {
      expect(parseHighlightFilter({ tag }), JSON.stringify(tag)).toEqual({})
    }
  })

  it('drops bad values and anything it doesn’t know', () => {
    expect(
      parseHighlightFilter({ q: ['a', 'b'], color: ['green'], noted: { on: true }, book: 'pride', status: 'deleted' }),
    ).toEqual({})
    expect(parseHighlightFilter({ q: '   ', color: null, noted: undefined })).toEqual({})
  })

  it('combines every field', () => {
    expect(parseHighlightFilter({ q: 'dance', color: 'pink', noted: '1', tag: 'quotes' })).toEqual({
      q: 'dance',
      color: 'pink',
      noted: true,
      tag: 'quotes',
    })
  })
})

describe('isFiltering', () => {
  it('is true when any field is set', () => {
    expect(isFiltering({})).toBe(false)
    expect(isFiltering({ q: 'a' })).toBe(true)
    expect(isFiltering({ color: 'blue' })).toBe(true)
    expect(isFiltering({ noted: true })).toBe(true)
    expect(isFiltering({ tag: 'quotes' })).toBe(true)
  })
})

describe('matchesHighlight', () => {
  const highlight = {
    text: 'It is a truth universally acknowledged',
    note: 'The café opening',
    color: 'yellow' as const,
    tags: ['stoicism', 'to-research'],
  }

  it('matches everything with no filter', () => {
    expect(matchesHighlight({}, highlight)).toBe(true)
    expect(matchesHighlight({}, { ...highlight, note: null })).toBe(true)
  })

  it('finds every word of the query in the passage, ignoring case', () => {
    expect(matchesHighlight({ q: 'TRUTH universally' }, highlight)).toBe(true)
    expect(matchesHighlight({ q: 'truth lies' }, highlight)).toBe(false)
  })

  it('finds a query only in the note', () => {
    expect(matchesHighlight({ q: 'opening' }, highlight)).toBe(true)
    expect(matchesHighlight({ q: 'opening' }, { ...highlight, note: null })).toBe(false)
  })

  it('folds accents, so “cafe” finds “café”', () => {
    expect(matchesHighlight({ q: 'cafe' }, highlight)).toBe(true)
    expect(matchesHighlight({ q: 'CAFÉ' }, { ...highlight, note: 'cafe' })).toBe(true)
  })

  it('needs the colour to match', () => {
    expect(matchesHighlight({ color: 'yellow' }, highlight)).toBe(true)
    expect(matchesHighlight({ color: 'blue' }, highlight)).toBe(false)
  })

  it('needs a note for noted', () => {
    expect(matchesHighlight({ noted: true }, highlight)).toBe(true)
    expect(matchesHighlight({ noted: true }, { ...highlight, note: null })).toBe(false)
  })

  it('needs the tag to be one of the highlight’s', () => {
    expect(matchesHighlight({ tag: 'stoicism' }, highlight)).toBe(true)
    expect(matchesHighlight({ tag: 'stoic' }, highlight)).toBe(false)
    expect(matchesHighlight({ tag: 'stoicism' }, { ...highlight, tags: [] })).toBe(false)
  })

  it('finds a query in the tags', () => {
    expect(matchesHighlight({ q: 'stoicism' }, highlight)).toBe(true)
    expect(matchesHighlight({ q: 'research truth' }, highlight)).toBe(true)
    expect(matchesHighlight({ q: 'stoicism' }, { ...highlight, tags: [] })).toBe(false)
  })

  it('needs every field to match when they are combined', () => {
    const filter = { q: 'truth', color: 'yellow', noted: true } as const
    expect(matchesHighlight(filter, highlight)).toBe(true)
    expect(matchesHighlight(filter, { ...highlight, color: 'pink' })).toBe(false)
    expect(matchesHighlight(filter, { ...highlight, note: null })).toBe(false)
    expect(matchesHighlight({ ...filter, q: 'lies' }, highlight)).toBe(false)
    expect(matchesHighlight({ ...filter, tag: 'stoicism' }, highlight)).toBe(true)
    expect(matchesHighlight({ ...filter, tag: 'quotes' }, highlight)).toBe(false)
  })
})
