import { describe, expect, it } from 'vitest'
import {
  countTags,
  MAX_TAGS,
  MAX_TAGS_IN_USE,
  normaliseTag,
  parseTags,
  TAG_MAX,
  tagsFromText,
} from '~/shared/highlights/tags'

describe('normaliseTag', () => {
  it('folds case and trims', () => {
    expect(normaliseTag('  Stoicism ')).toBe('stoicism')
  })

  it('drops one leading #', () => {
    expect(normaliseTag('#quotes')).toBe('quotes')
    expect(normaliseTag('##quotes')).toBeNull()
  })

  it('keeps accents and letters in any script, in one Unicode form', () => {
    expect(normaliseTag('Café')).toBe('café')
    expect(normaliseTag('café')).toBe('café')
    expect(normaliseTag('Ἀρετή')).toBe('ἀρετή')
    expect(normaliseTag('読書')).toBe('読書')
  })

  it('keeps the combining marks words in many scripts are spelt with, but never as the first character', () => {
    expect(normaliseTag('हिंदी')).toBe('हिंदी')
    expect(normaliseTag('İstanbul')).toBe('i\u0307stanbul')
    expect(normaliseTag('\u0301a')).toBeNull()
  })

  it('keeps digits, hyphens and underscores after the first character', () => {
    expect(normaliseTag('to-research')).toBe('to-research')
    expect(normaliseTag('book_2')).toBe('book_2')
    expect(normaliseTag('y1984')).toBe('y1984')
    expect(normaliseTag('2024-q1')).toBe('2024-q1')
  })

  it('refuses a tag made of digits alone, which Obsidian would not read as a tag', () => {
    expect(normaliseTag('1984')).toBeNull()
    expect(normaliseTag('#٣')).toBeNull()
  })

  it('refuses a number written with an exponent, which the address bar would read as a number', () => {
    for (const text of ['1e5', '2E10', '1e-5']) expect(normaliseTag(text), text).toBeNull()
    expect(normaliseTag('1e5x')).toBe('1e5x')
    expect(normaliseTag('e5')).toBe('e5')
  })

  it('refuses spaces, punctuation, a leading hyphen or underscore, and nothing at all', () => {
    for (const text of ['two words', 'what?', 'a/b', 'a.b', '-x', '_x', '', '   ', '#', 'emoji😀']) {
      expect(normaliseTag(text), text).toBeNull()
    }
  })

  it('takes up to TAG_MAX characters, counting code points', () => {
    expect(TAG_MAX).toBe(32)
    expect(normaliseTag('a'.repeat(32))).toBe('a'.repeat(32))
    expect(normaliseTag('a'.repeat(33))).toBeNull()
    expect(normaliseTag('𝒜'.repeat(32))).toBe('𝒜'.repeat(32))
  })
})

describe('parseTags', () => {
  it('normalises each tag and drops duplicates, keeping the first', () => {
    expect(parseTags(['Stoicism', '#quotes', 'stoicism', 'QUOTES'])).toEqual(['stoicism', 'quotes'])
  })

  it('accepts no tags', () => {
    expect(parseTags([])).toEqual([])
  })

  it('takes up to MAX_TAGS, counted after duplicates are dropped', () => {
    expect(MAX_TAGS).toBe(10)
    const ten = Array.from({ length: 10 }, (_, i) => `t${i}`)
    expect(parseTags(ten)).toEqual(ten)
    expect(parseTags([...ten, 't0'])).toEqual(ten)
    expect(parseTags([...ten, 'eleven'])).toBeNull()
  })

  it('stops reading a long list once it has too many tags', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => `t${i}`)
    let read = 0
    const counted = new Proxy(many, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) read += 1
        return Reflect.get(target, key, receiver)
      },
    })
    expect(parseTags(counted)).toBeNull()
    expect(read).toBe(MAX_TAGS + 1)
  })

  it('refuses anything but an array of good tags', () => {
    for (const value of [null, undefined, 'stoicism', 3, {}, ['ok', 3], ['ok', 'not ok'], ['a'.repeat(33)]]) {
      expect(parseTags(value), JSON.stringify(value)).toBeNull()
    }
  })
})

describe('tagsFromText', () => {
  it('splits on commas and runs of spaces', () => {
    expect(tagsFromText('stoicism, quotes  to-research,,#Later\n')).toEqual([
      'stoicism',
      'quotes',
      'to-research',
      'later',
    ])
  })

  it('reads empty text as no tags', () => {
    expect(tagsFromText('')).toEqual([])
    expect(tagsFromText(' , ')).toEqual([])
  })

  it('refuses the whole text when one tag is bad or there are too many', () => {
    expect(tagsFromText('good what?')).toBeNull()
    expect(tagsFromText(Array.from({ length: 11 }, (_, i) => `t${i}`).join(' '))).toBeNull()
  })
})

describe('countTags', () => {
  it('counts each tag, most used first, then by name', () => {
    const highlights = [
      { tags: ['quotes', 'stoicism'] },
      { tags: ['stoicism', 'art'] },
      { tags: [] },
      { tags: ['zen'] },
    ]
    expect(countTags(highlights)).toEqual([
      { tag: 'stoicism', count: 2 },
      { tag: 'art', count: 1 },
      { tag: 'quotes', count: 1 },
      { tag: 'zen', count: 1 },
    ])
    expect(countTags([])).toEqual([])
  })

  it('keeps the MAX_TAGS_IN_USE most used', () => {
    expect(MAX_TAGS_IN_USE).toBe(50)
    const tags = Array.from({ length: 60 }, (_, i) => `t${String(i).padStart(2, '0')}`)
    const counted = countTags([{ tags }, { tags: ['t59'] }])
    expect(counted).toHaveLength(50)
    expect(counted[0]).toEqual({ tag: 't59', count: 2 })
    expect(counted.at(-1)).toEqual({ tag: 't48', count: 1 })
  })
})
