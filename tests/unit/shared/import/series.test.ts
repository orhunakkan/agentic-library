import { describe, expect, it } from 'vitest'
import {
  parseSeriesNumber,
  SERIES_MAX,
  SERIES_NUMBER_PATTERN,
  seriesForUpload,
  seriesLine,
  seriesNumberText,
} from '~/shared/import/series'

describe('parseSeriesNumber', () => {
  it('reads whole numbers, with or without a zero fraction and spaces around them', () => {
    expect(parseSeriesNumber('2')).toBe(2)
    expect(parseSeriesNumber('2.0')).toBe(2)
    expect(parseSeriesNumber(' 2 ')).toBe(2)
  })

  it('reads a fractional number, as Calibre writes for a novella between two books', () => {
    expect(parseSeriesNumber('1.5')).toBe(1.5)
  })

  it('rounds to two places', () => {
    expect(parseSeriesNumber('1.234')).toBe(1.23)
    expect(parseSeriesNumber('1.235')).toBe(1.24)
  })

  it('takes 0 and 9999.99 and nothing past them', () => {
    expect(parseSeriesNumber('0')).toBe(0)
    expect(parseSeriesNumber('9999.99')).toBe(9999.99)
    expect(parseSeriesNumber('9999.999')).toBeNull()
    expect(parseSeriesNumber('10000')).toBeNull()
  })

  it('refuses words, signs, exponents and empty text', () => {
    for (const text of ['Book 3', '-1', '+1', '1e3', '1,5', '', '  ', 'NaN', 'Infinity', '1.', '.5'])
      expect(parseSeriesNumber(text), text).toBeNull()
  })
})

describe('SERIES_NUMBER_PATTERN', () => {
  it('lets a form post what parseSeriesNumber reads, and stops what it refuses for its shape', () => {
    const whole = new RegExp(`^(?:${SERIES_NUMBER_PATTERN})$`, 'v')
    for (const text of ['2', '2.0', ' 2 ', '1.5', '0', '9999.99']) expect(whole.test(text), text).toBe(true)
    for (const text of ['Book 3', '-1', '+1', '1e3', '1,5', '1.', '.5', '10000'])
      expect(whole.test(text), text).toBe(false)
  })
})

describe('seriesNumberText', () => {
  it('writes a number without trailing zeros', () => {
    expect(seriesNumberText(2)).toBe('2')
    expect(seriesNumberText(1.5)).toBe('1.5')
    expect(seriesNumberText(1.25)).toBe('1.25')
  })
})

describe('seriesLine', () => {
  it('names the book’s place in its series', () => {
    expect(seriesLine('The Expanse', 2)).toBe('Book 2 of The Expanse')
    expect(seriesLine('The Expanse', 1.5)).toBe('Book 1.5 of The Expanse')
  })

  it('says only the series when the book has no number', () => {
    expect(seriesLine('The Expanse', null)).toBe('Part of The Expanse')
  })
})

describe('SERIES_MAX', () => {
  it('matches the database’s limit on a series name', () => {
    expect(SERIES_MAX).toBe(200)
  })
})

describe('seriesForUpload', () => {
  it('trims the name, and sends no number without one', () => {
    expect(seriesForUpload({ series: ' The Expanse ', seriesNumber: 2 })).toEqual({
      series: 'The Expanse',
      seriesNumber: 2,
    })
    expect(seriesForUpload({ series: '  ', seriesNumber: 2 })).toEqual({ series: null, seriesNumber: null })
    expect(seriesForUpload({ series: null, seriesNumber: null })).toEqual({ series: null, seriesNumber: null })
  })
})
