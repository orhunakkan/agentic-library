import { describe, expect, it } from 'vitest'
import { parseFinished, parseGoal, parseYearGoal } from '~/server/reading-stats/input'
import { privateBookSlug } from '~/shared/content/book-slug'

describe('parseGoal', () => {
  it('takes a goal choice and a time zone', () => {
    expect(parseGoal({ minutes: 30, zone: 'Europe/Istanbul' })).toEqual({ minutes: 30, zone: 'Europe/Istanbul' })
    expect(parseGoal({ minutes: 5, zone: 'UTC' })).toEqual({ minutes: 5, zone: 'UTC' })
  })

  it('refuses a goal outside the choices, a bad zone, missing or extra fields, and anything else', () => {
    for (const value of [
      { minutes: 25, zone: 'UTC' },
      { minutes: '30', zone: 'UTC' },
      { minutes: 30, zone: 'Mars/Olympus' },
      { minutes: 30 },
      { zone: 'UTC' },
      { minutes: 30, zone: 'UTC', day: '2026-11-21' },
      [30, 'UTC'],
      null,
      'goal',
    ]) {
      expect(parseGoal(value)).toBeNull()
    }
  })
})

describe('parseFinished', () => {
  it('takes a catalogue or private slug and whether it is finished', () => {
    expect(parseFinished({ book: 'pride-and-prejudice', finished: true })).toEqual({
      book: 'pride-and-prejudice',
      finished: true,
    })
    const own = privateBookSlug('0f9b8c7e-1d2a-4b3c-8d4e-5f6a7b8c9d0e')
    expect(parseFinished({ book: own, finished: false })).toEqual({ book: own, finished: false })
  })

  it('refuses a bad slug, a non-boolean, missing or extra fields', () => {
    for (const value of [
      { book: '../etc', finished: true },
      { book: '', finished: true },
      { book: 'emma', finished: 'yes' },
      { book: 'emma' },
      { finished: true },
      { book: 'emma', finished: true, title: 'Emma' },
      null,
    ]) {
      expect(parseFinished(value)).toBeNull()
    }
  })
})

describe('parseYearGoal', () => {
  it('takes books, hours or both as whole numbers in range, and a time zone', () => {
    expect(parseYearGoal({ books: 24, hours: 200, zone: 'Europe/Istanbul' })).toEqual({
      books: 24,
      hours: 200,
      zone: 'Europe/Istanbul',
    })
    expect(parseYearGoal({ books: 1, hours: null, zone: 'UTC' })).toEqual({ books: 1, hours: null, zone: 'UTC' })
    expect(parseYearGoal({ books: null, hours: 5000, zone: 'UTC' })).toEqual({ books: null, hours: 5000, zone: 'UTC' })
    expect(parseYearGoal({ books: 1000, hours: 1, zone: 'UTC' })).toEqual({ books: 1000, hours: 1, zone: 'UTC' })
  })

  it('takes both null, which clears the year’s goal', () => {
    expect(parseYearGoal({ books: null, hours: null, zone: 'UTC' })).toEqual({ books: null, hours: null, zone: 'UTC' })
  })

  it('refuses numbers out of range or not whole, a bad zone, missing or extra fields, and anything else', () => {
    for (const value of [
      { books: 0, hours: null, zone: 'UTC' },
      { books: 1001, hours: null, zone: 'UTC' },
      { books: null, hours: 0, zone: 'UTC' },
      { books: null, hours: 5001, zone: 'UTC' },
      { books: -3, hours: 10, zone: 'UTC' },
      { books: 2.5, hours: null, zone: 'UTC' },
      { books: null, hours: Number.NaN, zone: 'UTC' },
      { books: '24', hours: null, zone: 'UTC' },
      { books: 24, hours: null, zone: 'Mars/Olympus' },
      { books: 24, hours: null },
      { books: 24, zone: 'UTC' },
      { hours: 10, zone: 'UTC' },
      { books: 24, hours: null, zone: 'UTC', year: 2026 },
      [24, null, 'UTC'],
      null,
      'goal',
    ]) {
      expect(parseYearGoal(value)).toBeNull()
    }
  })
})
