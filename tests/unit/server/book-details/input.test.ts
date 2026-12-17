import { describe, expect, it } from 'vitest'
import { parseApply, parseDetailsForm, parseLookup } from '~/server/book-details/input'

const form = (fields: Record<string, string | string[] | undefined>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields))
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) data.append(key, v)
  return data
}

const now = new Date('2026-11-05T00:00:00Z')
const details = {
  intent: 'details',
  title: ' Field  Notes ',
  author: 'Ada',
  description: '',
  isbn: '',
  publisher: '',
  year: '',
}

describe('parseDetailsForm', () => {
  it('takes the details, cleaned, with empty fields as null', () => {
    expect(parseDetailsForm(form(details), now)).toEqual({
      intent: 'details',
      title: 'Field Notes',
      author: 'Ada',
      details: {
        description: null,
        isbn: null,
        publisher: null,
        publishedYear: null,
        series: null,
        seriesNumber: null,
      },
    })
    const full = {
      ...details,
      description: 'One <b>line</b>.\r\n\r\nTwo.',
      isbn: '0-14-143951-3',
      publisher: ' Me ',
      year: '2027',
    }
    expect(parseDetailsForm(form(full), now)).toMatchObject({
      details: { description: 'One line.\n\nTwo.', isbn: '9780141439518', publisher: 'Me', publishedYear: 2027 },
    })
  })

  it('takes a series, cleaned, and its number', () => {
    expect(
      parseDetailsForm(form({ ...details, series: '  The \u0007 Expanse ', series_number: ' 1.50 ' }), now),
    ).toMatchObject({ details: { series: 'The Expanse', seriesNumber: 1.5 } })
    expect(parseDetailsForm(form({ ...details, series: 'The Expanse', series_number: '' }), now)).toMatchObject({
      details: { series: 'The Expanse', seriesNumber: null },
    })
  })

  it('drops a series number with no series', () => {
    expect(parseDetailsForm(form({ ...details, series: ' ', series_number: '2' }), now)).toMatchObject({
      details: { series: null, seriesNumber: null },
    })
  })

  it('refuses a series number that isn’t one, and a series name too long', () => {
    for (const bad of ['Book 3', '-1', '10000'])
      expect(parseDetailsForm(form({ ...details, series: 'The Expanse', series_number: bad }), now), bad).toEqual({
        problem: 'invalid',
      })
    expect(parseDetailsForm(form({ ...details, series: 's'.repeat(201) }), now)).toEqual({ problem: 'invalid' })
    expect(parseDetailsForm(form({ ...details, series: ['a', 'b'] }), now)).toEqual({ problem: 'invalid' })
  })

  it('takes a language and a text direction, with auto as null', () => {
    const parsed = (more: Record<string, string>) => parseDetailsForm(form({ ...details, ...more }), now)
    expect(parsed({ language: ' fa-IR ', direction: 'rtl' })).toMatchObject({ language: 'fa-IR', textDirection: 'rtl' })
    expect(parsed({ language: 'he', direction: 'ltr' })).toMatchObject({ language: 'he', textDirection: 'ltr' })
    expect(parsed({ language: 'ar', direction: 'auto' })).toMatchObject({ language: 'ar', textDirection: null })
  })

  it('takes vertical as no direction of its own, and every other answer as not vertical', () => {
    const parsed = (direction: string) => parseDetailsForm(form({ ...details, direction }), now)
    expect(parsed('vertical')).toMatchObject({ textDirection: null, vertical: true })
    expect(parsed('auto')).toMatchObject({ textDirection: null, vertical: false })
    expect(parsed('ltr')).toMatchObject({ textDirection: 'ltr', vertical: false })
    expect(parsed('rtl')).toMatchObject({ textDirection: 'rtl', vertical: false })
  })

  it('leaves the language and direction out when the form has no such fields, as a page from before them posts', () => {
    const parsed = parseDetailsForm(form(details), now)
    expect(parsed).not.toHaveProperty('language')
    expect(parsed).not.toHaveProperty('textDirection')
    expect(parsed).not.toHaveProperty('vertical')
  })

  it('refuses a language that isn’t a BCP 47 tag, and a direction that isn’t auto, ltr, rtl or vertical', () => {
    for (const language of ['', 'english', 'e', 'en_GB', 'en-', `en-${'x'.repeat(40)}`])
      expect(parseDetailsForm(form({ ...details, language }), now), language).toEqual({ problem: 'invalid' })
    for (const direction of ['', 'RTL', 'ttb', 'right'])
      expect(parseDetailsForm(form({ ...details, direction }), now), direction).toEqual({ problem: 'invalid' })
    expect(parseDetailsForm(form({ ...details, language: ['en', 'ar'] }), now)).toEqual({ problem: 'invalid' })
  })

  it('takes remove-cover on its own', () => {
    expect(parseDetailsForm(form({ intent: 'remove-cover' }), now)).toEqual({ intent: 'remove-cover' })
  })

  it('refuses a bad ISBN, a long description, and anything else malformed', () => {
    expect(parseDetailsForm(form({ ...details, isbn: '9780141439519' }), now)).toEqual({ problem: 'invalid-isbn' })
    expect(parseDetailsForm(form({ ...details, description: 'word '.repeat(801) }), now)).toEqual({
      problem: 'too-long',
    })
    for (const bad of [
      { ...details, title: ' ' },
      { ...details, author: '' },
      { ...details, title: 't'.repeat(301) },
      { ...details, author: 'a'.repeat(201) },
      { ...details, publisher: 'p'.repeat(201) },
      { ...details, year: '2028' },
      { ...details, year: '0' },
      { ...details, year: '19x9' },
      { ...details, title: ['a', 'b'] },
      { ...details, owner: 'someone' },
      { intent: 'delete' },
      {},
    ])
      expect(parseDetailsForm(form(bad), now)).toEqual({ problem: 'invalid' })
    const file = new FormData()
    file.append('intent', new Blob(['x']))
    expect(parseDetailsForm(file, now)).toEqual({ problem: 'invalid' })
  })
})

describe('parseLookup', () => {
  it('searches by a valid ISBN first, else by title and author', () => {
    expect(parseLookup({ title: 'Pride', author: 'Austen', isbn: '978-0-14-143951-8' })).toEqual({
      by: 'isbn',
      isbn: '9780141439518',
    })
    expect(parseLookup({ title: ' Pride  and Prejudice ', author: 'Austen', isbn: '123' })).toEqual({
      by: 'title',
      title: 'Pride and Prejudice',
      author: 'Austen',
    })
    expect(parseLookup({ title: 'Pride' })).toEqual({ by: 'title', title: 'Pride', author: '' })
  })

  it('refuses an empty query, other fields, wrong types and long text', () => {
    for (const bad of [
      {},
      { title: ' ', isbn: '' },
      { title: 'x', book: 'id' },
      { title: 3 },
      { title: 'x', author: ['y'] },
      { title: 't'.repeat(301) },
      { title: 'x', author: 'a'.repeat(201) },
      'title',
      null,
      [],
    ])
      expect(parseLookup(bad)).toBeNull()
  })
})

describe('parseApply', () => {
  it('takes a work id, a cover id or null, and the two choices', () => {
    const body = { work: 'OL66554W', coverId: 14348537, useCover: true, useDescription: false }
    const parsed = { source: 'open-library', ...body }
    expect(parseApply(parsed)).toEqual(parsed)
    expect(parseApply({ ...body, coverId: null })).toEqual({ ...parsed, coverId: null })
    expect(parseApply({ work: 'OL1W', useCover: false, useDescription: true })).toMatchObject({ coverId: null })
  })

  it('takes a body that names no source, as an older page sends it, as Open Library’s', () => {
    const body = { work: 'OL66554W', coverId: 1, useCover: true, useDescription: false }
    expect(parseApply(body)).toEqual({ source: 'open-library', ...body })
  })

  it('takes a Google Books volume and the two choices', () => {
    const body = { source: 'google-books', volume: 's1gVAAAAYA-_', useCover: true, useDescription: false }
    expect(parseApply(body)).toEqual(body)
  })

  it('refuses a bad volume id, another source, and one source’s fields with the other', () => {
    const body = { source: 'google-books', volume: 's1gVAAAAYAAJ', useCover: true, useDescription: true }
    for (const bad of [
      { ...body, volume: 's1gVAAAAYAA' },
      { ...body, volume: '../../../etc' },
      { ...body, volume: 12 },
      { ...body, volume: undefined },
      { ...body, source: 'amazon' },
      { ...body, source: 'open-library' },
      { ...body, source: undefined },
      { ...body, work: 'OL1W' },
      { ...body, coverId: 1 },
      { ...body, useCover: 'yes' },
      { source: 'google-books', work: 'OL1W', coverId: null, useCover: true, useDescription: true },
    ])
      expect(parseApply(bad), JSON.stringify(bad)).toBeNull()
  })

  it('refuses a work id that isn’t OL…W, a bad cover id and anything else', () => {
    const body = { work: 'OL66554W', coverId: 1, useCover: true, useDescription: true }
    for (const bad of [
      { ...body, work: 'OL66554M' },
      { ...body, work: '/works/OL66554W' },
      { ...body, work: 'OL1234567890123W' },
      { ...body, coverId: 0 },
      { ...body, coverId: 1.5 },
      { ...body, coverId: '1' },
      { ...body, coverId: Number.MAX_SAFE_INTEGER + 1 },
      { ...body, useCover: 'yes' },
      { ...body, description: 'x' },
      null,
    ])
      expect(parseApply(bad)).toBeNull()
  })
})
