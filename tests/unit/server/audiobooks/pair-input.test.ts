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
