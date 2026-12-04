import { describe, expect, it } from 'vitest'
import { parsePairForm } from '~/server/audiobooks/pair-input'

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields))
    for (const v of Array.isArray(value) ? value : [value]) data.append(key, v)
  return data
}

const EBOOK = '0b7e2f9c-4d1a-4c3e-9f5b-2a6d8e1c7b30'

describe('parsePairForm', () => {
  it('takes a pair with its ebook, and an unpair with nothing else', () => {
    expect(parsePairForm(form({ intent: 'pair', ebook: EBOOK }))).toEqual({ intent: 'pair', ebook: EBOOK })
    expect(parsePairForm(form({ intent: 'unpair' }))).toEqual({ intent: 'unpair' })
  })

  it('refuses a pair without an ebook, or with one that is not a UUID', () => {
    expect(parsePairForm(form({ intent: 'pair' }))).toEqual({ problem: 'invalid' })
    expect(parsePairForm(form({ intent: 'pair', ebook: '' }))).toEqual({ problem: 'invalid' })
    expect(parsePairForm(form({ intent: 'pair', ebook: 'not-a-uuid' }))).toEqual({ problem: 'invalid' })
    expect(parsePairForm(form({ intent: 'pair', ebook: `${EBOOK} ` }))).toEqual({ problem: 'invalid' })
  })

  it('refuses an extra field, and an ebook on an unpair', () => {
    expect(parsePairForm(form({ intent: 'pair', ebook: EBOOK, title: 'Mine' }))).toEqual({ problem: 'invalid' })
    expect(parsePairForm(form({ intent: 'unpair', ebook: EBOOK }))).toEqual({ problem: 'invalid' })
  })

  it('refuses a repeated field', () => {
    expect(parsePairForm(form({ intent: 'pair', ebook: [EBOOK, EBOOK] }))).toEqual({ problem: 'invalid' })
    expect(parsePairForm(form({ intent: ['unpair', 'unpair'] }))).toEqual({ problem: 'invalid' })
  })

  it('refuses any other intent', () => {
    expect(parsePairForm(form({ intent: 'details', ebook: EBOOK }))).toEqual({ problem: 'invalid' })
    expect(parsePairForm(form({ ebook: EBOOK }))).toEqual({ problem: 'invalid' })
  })
})

describe('parsePairForm’s chapter matches', () => {
  it('takes one field per audio chapter, each empty for "not in the ebook" or a text chapter index', () => {
    expect(parsePairForm(form({ intent: 'chapter-map', c2: '', c1: '0', c3: '12' }))).toEqual({
      intent: 'chapter-map',
      map: [0, null, 12],
    })
  })

  it('takes a rematch with nothing else', () => {
    expect(parsePairForm(form({ intent: 'rematch' }))).toEqual({ intent: 'rematch' })
    expect(parsePairForm(form({ intent: 'rematch', c1: '0' }))).toEqual({ problem: 'invalid' })
  })

  it.each([
    ['no chapters', { intent: 'chapter-map' }],
    ['a gap in the chapters', { intent: 'chapter-map', c1: '0', c3: '1' }],
    ['chapters not from 1', { intent: 'chapter-map', c2: '0' }],
    ['a chapter 0', { intent: 'chapter-map', c0: '0', c1: '0' }],
    ['a leading zero in a chapter', { intent: 'chapter-map', c01: '0' }],
    ['a negative index', { intent: 'chapter-map', c1: '-1' }],
    ['an index past 999', { intent: 'chapter-map', c1: '1000' }],
    ['an index that is not a number', { intent: 'chapter-map', c1: 'one' }],
    ['a fractional index', { intent: 'chapter-map', c1: '1.5' }],
    ['a padded index', { intent: 'chapter-map', c1: ' 1' }],
    ['a repeated chapter', { intent: 'chapter-map', c1: ['0', '1'] }],
    ['another field', { intent: 'chapter-map', c1: '0', ebook: EBOOK }],
  ])('refuses %s', (_, fields) => {
    expect(parsePairForm(form(fields))).toEqual({ problem: 'invalid' })
  })

  it('refuses more chapters than an audiobook may have', () => {
    const fields: Record<string, string> = { intent: 'chapter-map' }
    for (let i = 1; i <= 1001; i++) fields[`c${i}`] = ''
    expect(parsePairForm(form(fields))).toEqual({ problem: 'invalid' })
    delete fields.c1001
    expect(parsePairForm(form(fields))).toMatchObject({ intent: 'chapter-map' })
  })
})
