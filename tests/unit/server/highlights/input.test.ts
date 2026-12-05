import { describe, expect, it } from 'vitest'
import { parseBookUpdate, parseUpdate } from '~/server/highlights/change'
import { parseCreate } from '~/server/highlights/input'
import { privateBookSlug } from '~/shared/content/book-slug'
import { MAX_NOTE, MAX_PASSAGE } from '~/shared/highlights/limits'

const base = {
  book: 'pride-and-prejudice',
  position: { chapter: 'functions', page: 2 },
  start: 10,
  end: 20,
  text: 'a function',
  color: 'yellow',
}

describe('parseCreate', () => {
  it('accepts the documented body, with or without a note', () => {
    expect(parseCreate(base)).toEqual({ ...base, note: null })
    expect(parseCreate({ ...base, note: null })).toEqual({ ...base, note: null })
    expect(parseCreate({ ...base, note: 'Mine.' })).toEqual({ ...base, note: 'Mine.' })
  })

  it('accepts printed pages and private book slugs', () => {
    const body = {
      ...base,
      book: privateBookSlug('6f1c0000-0000-4000-8000-000000000000'),
      position: { printedPage: 112 },
    }
    expect(parseCreate(body)).toEqual({ ...body, note: null })
  })

  it('cleans the note but never the passage', () => {
    const parsed = parseCreate({ ...base, text: '  a\u0007 b  ', note: '  Café\u0007 one\ntwo\t ' })
    expect(parsed?.text).toBe('  a\u0007 b  ')
    expect(parsed?.note).toBe('Café one\ntwo')
    expect(parseCreate({ ...base, note: '   ' })?.note).toBeNull()
  })

  it('counts characters, not UTF-16 units, against the caps', () => {
    expect(parseCreate({ ...base, text: '😀'.repeat(MAX_PASSAGE) })).not.toBeNull()
    expect(parseCreate({ ...base, text: 'x'.repeat(MAX_PASSAGE + 1) })).toBeNull()
    expect(parseCreate({ ...base, note: '😀'.repeat(MAX_NOTE) })).not.toBeNull()
    expect(parseCreate({ ...base, note: 'x'.repeat(MAX_NOTE + 1) })).toBeNull()
  })

  it('accepts an id the browser made, a UUID', () => {
    const id = '0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b'
    expect(parseCreate({ ...base, id })).toEqual({ ...base, id, note: null })
  })

  it('refuses an id that is not a lowercase UUID', () => {
    for (const id of [
      '',
      'abc',
      5,
      null,
      '0B6F3C1E-2A4D-4E8F-9A1B-3C5D7E9F1A2B',
      '0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2',
    ]) {
      expect(parseCreate({ ...base, id }), JSON.stringify(id)).toBeNull()
    }
  })

  it('accepts tags, normalised, so an offline create with tags is one request', () => {
    expect(parseCreate({ ...base, tags: ['Stoicism', '#quotes', 'stoicism'] })).toEqual({
      ...base,
      note: null,
      tags: ['stoicism', 'quotes'],
    })
    expect(parseCreate({ ...base, tags: [] })).toEqual({ ...base, note: null, tags: [] })
  })

  it('refuses bad tags', () => {
    for (const tags of [['two words'], 'stoicism', null, Array.from({ length: 11 }, (_, i) => `t${i}`)]) {
      expect(parseCreate({ ...base, tags }), JSON.stringify(tags)).toBeNull()
    }
  })

  it('refuses anything else', () => {
    for (const bad of [
      null,
      [],
      'text',
      { ...base, extra: 1 },
      { ...base, prefix: 'trust me' },
      { ...base, book: '../etc' },
      { ...base, book: 'u-not-a-uuid' },
      { ...base, book: 'x'.repeat(201) },
      { ...base, position: { chapter: 'functions', page: 0 } },
      { ...base, position: null },
      { ...base, start: -1 },
      { ...base, start: 1.5 },
      { ...base, start: 20, end: 20 },
      { ...base, start: 21, end: 20 },
      { ...base, end: '20' },
      { ...base, end: 1e12 },
      { ...base, text: '' },
      { ...base, text: 5 },
      { ...base, text: '\ud83d' },
      { ...base, color: 'purple' },
      { ...base, color: undefined },
      { ...base, note: 5 },
    ]) {
      expect(parseCreate(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('parseUpdate', () => {
  it('accepts a colour, a note, both, and a delete', () => {
    expect(parseUpdate({ intent: 'update', color: 'green' })).toEqual({ intent: 'update', color: 'green' })
    expect(parseUpdate({ intent: 'update', note: ' Hi\n ' })).toEqual({ intent: 'update', note: 'Hi' })
    expect(parseUpdate({ intent: 'update', color: 'pink', note: 'x' })).toEqual({
      intent: 'update',
      color: 'pink',
      note: 'x',
    })
    expect(parseUpdate({ intent: 'delete' })).toEqual({ intent: 'delete' })
  })

  it('removes the note for null or an empty string', () => {
    expect(parseUpdate({ intent: 'update', note: null })).toEqual({ intent: 'update', note: null })
    expect(parseUpdate({ intent: 'update', note: '  ' })).toEqual({ intent: 'update', note: null })
  })

  it('refuses anything else', () => {
    for (const bad of [
      null,
      {},
      { intent: 'update' },
      { intent: 'update', color: 'purple' },
      { intent: 'update', note: 7 },
      { intent: 'update', note: 'x'.repeat(MAX_NOTE + 1) },
      { intent: 'update', color: 'green', text: 'changed' },
      { intent: 'delete', id: 'x' },
      { intent: 'remove' },
    ]) {
      expect(parseUpdate(bad), JSON.stringify(bad)).toBeNull()
    }
  })

  it('refuses tags, which repository highlights don’t have', () => {
    expect(parseUpdate({ intent: 'update', tags: ['stoicism'] })).toBeNull()
    expect(parseUpdate({ intent: 'update', color: 'green', tags: [] })).toBeNull()
  })
})

describe('parseBookUpdate', () => {
  it('accepts tags alone, normalised, and an empty list to clear them', () => {
    expect(parseBookUpdate({ intent: 'update', tags: ['#Stoicism', 'quotes'] })).toEqual({
      intent: 'update',
      tags: ['stoicism', 'quotes'],
    })
    expect(parseBookUpdate({ intent: 'update', tags: [] })).toEqual({ intent: 'update', tags: [] })
  })

  it('accepts tags with a colour and a note', () => {
    expect(parseBookUpdate({ intent: 'update', color: 'pink', note: 'x', tags: ['later'] })).toEqual({
      intent: 'update',
      color: 'pink',
      note: 'x',
      tags: ['later'],
    })
  })

  it('accepts everything parseUpdate does', () => {
    expect(parseBookUpdate({ intent: 'update', color: 'green' })).toEqual({ intent: 'update', color: 'green' })
    expect(parseBookUpdate({ intent: 'delete' })).toEqual({ intent: 'delete' })
  })

  it('refuses bad tags, and everything parseUpdate refuses', () => {
    for (const bad of [
      { intent: 'update', tags: ['two words'] },
      { intent: 'update', tags: 'stoicism' },
      { intent: 'update', tags: null },
      { intent: 'update', tags: Array.from({ length: 11 }, (_, i) => `t${i}`) },
      { intent: 'update', color: 'green', tags: ['a'.repeat(33)] },
      { intent: 'update' },
      { intent: 'update', color: 'purple' },
      { intent: 'update', tags: [], text: 'changed' },
      { intent: 'delete', tags: [] },
    ]) {
      expect(parseBookUpdate(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})
