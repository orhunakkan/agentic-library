import { describe, expect, it } from 'vitest'
import { libraryQueryWords, libraryTsQuery } from '~/shared/library-search/query'

describe('libraryQueryWords', () => {
  it('folds accents and case, and splits on anything but letters and digits', () => {
    expect(libraryQueryWords('Café  CRÈME')).toEqual(['cafe', 'creme'])
    expect(libraryQueryWords('self-reliance, l\'été; "quoted" (1984)')).toEqual([
      'self',
      'reliance',
      'ete',
      'quoted',
      '1984',
    ])
  })

  it('drops words of one character and repeated words', () => {
    expect(libraryQueryWords('a b cd I x9 cd')).toEqual(['cd', 'x9'])
  })

  it('keeps the first 8 words', () => {
    expect(libraryQueryWords('one two three four five six seven eight nine ten')).toEqual([
      'one',
      'two',
      'three',
      'four',
      'five',
      'six',
      'seven',
      'eight',
    ])
  })

  it('is empty for symbols, spaces or nothing', () => {
    expect(libraryQueryWords("'&|!:*()<-> \\ ")).toEqual([])
    expect(libraryQueryWords('')).toEqual([])
  })
})

describe('libraryTsQuery', () => {
  it('asks for every word as a prefix, by default and with match all', () => {
    expect(libraryTsQuery('self-reliance')).toBe("'self':* & 'reliance':*")
    expect(libraryTsQuery('Café reli', { match: 'all' })).toBe("'cafe':* & 'reli':*")
  })

  it('asks for any word with match any', () => {
    expect(libraryTsQuery('who is Ishmael?', { match: 'any' })).toBe("'who':* | 'is':* | 'ishmael':*")
  })

  it('lets only letters and digits through, so the query is never malformed', () => {
    expect(libraryTsQuery("it's a 'quote' & | ! <-> :*")).toBe("'it':* & 'quote':*")
  })

  it('is null when nothing is left to search for', () => {
    expect(libraryTsQuery('a')).toBeNull()
    expect(libraryTsQuery('?!—')).toBeNull()
    expect(libraryTsQuery('   ')).toBeNull()
  })
})
