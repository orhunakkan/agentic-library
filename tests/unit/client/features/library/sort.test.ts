import { describe, expect, it } from 'vitest'
import { isLibrarySort, LIBRARY_SORTS, SORT_LABELS, sortShelfBooks } from '~/client/features/library/sort'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

import type { Shelf, ShelfBook } from '~/shared/content/library'

const book = (slug: string, title: string, author: string): ShelfBook => ({
  slug,
  title,
  author,
  order: 0,
  href: `/library/s/${slug}`,
  coverUrl: '',
  hasAudio: false,
  cover: { background: ['#000000', '#111111'], ink: '#ffffff', motif: 'arch' },
  image: null,
})

const shelf = (slug: string, books: ShelfBook[]): Shelf => ({
  slug,
  title: slug,
  description: '',
  collectionSlug: slug,
  kind: 'chapter',
  tone: 'default',
  hue: 'violet',
  hasAudio: false,
  books,
})

const slugsOf = (shelves: readonly Shelf[]) => shelves.map((s) => s.books.map((b) => b.slug))
const NONE: ReadonlyMap<string, number> = new Map()

const series = shelf('series', [
  book('walden', 'Walden', 'Henry David Thoreau'),
  book('essays', 'Essays', 'Ralph Waldo Emerson'),
  book('emma', 'Emma', 'Jane Austen'),
])
const other = shelf('other', [book('persuasion', 'Persuasion', 'Jane Austen'), book('aeneid', 'Aeneid', 'Virgil')])

describe('LIBRARY_SORTS', () => {
  it('lists shelf order, recently read, title, author and series, each with its label', () => {
    expect(LIBRARY_SORTS.map((sort) => english._(SORT_LABELS[sort]))).toEqual([
      'Shelf order',
      'Recently read',
      'Title',
      'Author',
      'Series',
    ])
  })

  it('knows its own values and nothing else', () => {
    for (const sort of LIBRARY_SORTS) expect(isLibrarySort(sort)).toBe(true)
    for (const value of ['', 'progress', 'Title', 7, undefined]) expect(isLibrarySort(value)).toBe(false)
  })
})

describe('sortShelves', () => {
  it('leaves the shelves as they are in shelf order', () => {
    const shelves = [series, other]
    expect(sortShelfBooks(shelves, 'shelf', NONE)).toBe(shelves)
  })

  it('sorts the books inside each shelf by title, keeping the shelves in their order', () => {
    expect(slugsOf(sortShelfBooks([series, other], 'title', NONE))).toEqual([
      ['emma', 'essays', 'walden'],
      ['aeneid', 'persuasion'],
    ])
  })

  it('does not change the shelves it was given', () => {
    sortShelfBooks([series], 'title', NONE)
    expect(slugsOf([series])).toEqual([['walden', 'essays', 'emma']])
  })

  it('sorts by author as the name is written, then by title', () => {
    const austen = shelf('austen', [
      book('persuasion', 'Persuasion', 'Jane Austen'),
      book('walden', 'Walden', 'Henry David Thoreau'),
      book('emma', 'Emma', 'Jane Austen'),
    ])
    expect(slugsOf(sortShelfBooks([austen], 'author', NONE))).toEqual([['walden', 'emma', 'persuasion']])
  })

  it('keeps shelf order for books with the same author and title', () => {
    const twins = shelf('twins', [book('b', 'Poems', 'Anon'), book('a', 'Poems', 'Anon'), book('c', 'Odes', 'Anon')])
    expect(slugsOf(sortShelfBooks([twins], 'author', NONE))).toEqual([['c', 'b', 'a']])
    expect(slugsOf(sortShelfBooks([twins], 'title', NONE))).toEqual([['c', 'b', 'a']])
  })

  it('puts numbers in titles in their order, "Book 2" before "Book 10"', () => {
    const numbered = shelf('numbered', [
      book('ten', 'Book 10', 'A'),
      book('two', 'Book 2', 'A'),
      book('one', 'Book 1', 'A'),
    ])
    expect(slugsOf(sortShelfBooks([numbered], 'title', NONE))).toEqual([['one', 'two', 'ten']])
  })

  it('sorts accented and lower-case names among the others, not after them', () => {
    const accents = shelf('accents', [
      book('zola', 'Nana', 'Zola'),
      book('eco', 'Baudolino', 'umberto Eco'),
      book('emile', 'Germinal', 'Émile Zola'),
      book('dumas', 'Twenty Years After', 'Alexandre Dumas'),
    ])
    expect(slugsOf(sortShelfBooks([accents], 'author', NONE))).toEqual([['dumas', 'emile', 'eco', 'zola']])
  })

  it('puts the books read most recently first, then the unread ones in shelf order', () => {
    const recent = new Map([
      ['emma', 100],
      ['walden', 300],
      ['aeneid', 200],
      ['not-in-the-library', 400],
    ])
    expect(slugsOf(sortShelfBooks([series, other], 'recent', recent))).toEqual([
      ['walden', 'emma', 'essays'],
      ['aeneid', 'persuasion'],
    ])
  })

  it('leaves a shelf in its order when none of its books has been read', () => {
    expect(slugsOf(sortShelfBooks([series], 'recent', NONE))).toEqual([['walden', 'essays', 'emma']])
  })
})

describe('the series sort', () => {
  const inSeries = (slug: string, title: string, name: string, number: number | null): ShelfBook => ({
    ...book(slug, title, 'Ada'),
    series: { name, number },
  })

  it('puts books in a series first, by series, then number, with fractional numbers between whole ones', () => {
    const mine = shelf('mine', [
      book('alone', 'Alone', 'Ada'),
      inSeries('cibola', 'Cibola Burn', 'The Expanse', 4),
      inSeries('wind', 'The Farthest Shore', 'earthsea', 3),
      inSeries('leviathan', 'Leviathan Wakes', 'The Expanse', 1),
      inSeries('churn', 'The Churn', 'The Expanse', 1.5),
      inSeries('calibans', 'Caliban’s War', 'The Expanse', 2),
      book('another', 'Another', 'Ada'),
    ])
    expect(slugsOf(sortShelfBooks([mine], 'series', NONE))).toEqual([
      ['wind', 'leviathan', 'churn', 'calibans', 'cibola', 'alone', 'another'],
    ])
  })

  it('puts a book with no number after the numbered ones of its series, by title', () => {
    const mine = shelf('mine', [
      inSeries('zeta', 'Zeta', 'Saga', null),
      inSeries('alpha', 'Alpha', 'Saga', null),
      inSeries('two', 'Two', 'Saga', 2),
      inSeries('ten', 'Ten', 'Saga', 10),
    ])
    expect(slugsOf(sortShelfBooks([mine], 'series', NONE))).toEqual([['two', 'ten', 'alpha', 'zeta']])
  })

  it('orders books with the same series and number by title', () => {
    const mine = shelf('mine', [inSeries('b', 'Beta', 'Saga', 1), inSeries('a', 'Alpha', 'Saga', 1)])
    expect(slugsOf(sortShelfBooks([mine], 'series', NONE))).toEqual([['a', 'b']])
  })

  it('keeps a shelf with no series, as a catalogue shelf is, in its order', () => {
    expect(slugsOf(sortShelfBooks([series, other], 'series', NONE))).toEqual([
      ['walden', 'essays', 'emma'],
      ['persuasion', 'aeneid'],
    ])
  })
})

describe('the sorts in the pseudo-locale', () => {
  it('leaves no English', () => {
    expect(untranslatedWords(LIBRARY_SORTS.map((sort) => pseudo._(SORT_LABELS[sort])))).toEqual([])
  })
})
