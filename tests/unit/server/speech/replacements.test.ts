import { describe, expect, it } from 'vitest'
import { parseReplacement } from '~/server/speech/replacements'

function parse(fields: Record<string, string>) {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
  return parseReplacement(form)
}

describe('parseReplacement', () => {
  it('takes a phrase and what to say, trimmed, with each run of spaces as one', () => {
    expect(parse({ phrase: '  Nguyen ', say: ' win ' })).toEqual({ phrase: 'Nguyen', say: 'win' })
    expect(parse({ phrase: 'New   York', say: 'the\u00a0 city' })).toEqual({ phrase: 'New York', say: 'the city' })
  })

  it('takes an empty say, to say nothing', () => {
    expect(parse({ phrase: 'ahem', say: '  ' })).toEqual({ phrase: 'ahem', say: '' })
  })

  it('takes 100 characters, an emoji counting as one, and no more', () => {
    const most = '🌟'.repeat(100)
    expect(parse({ phrase: most, say: most })).toEqual({ phrase: most, say: most })
    expect(parse({ phrase: `${most}a`, say: '' })).toBeNull()
    expect(parse({ phrase: 'a', say: `${most}a` })).toBeNull()
  })

  it.each([
    ['no phrase', { say: 'win' }],
    ['no say', { phrase: 'Nguyen' }],
    ['a blank phrase', { phrase: '  ', say: 'win' }],
    ['a line break', { phrase: 'New\nYork', say: '' }],
    ['a control character', { phrase: 'a\u0000b', say: '' }],
    ['a control character to say', { phrase: 'a', say: 'b\u0007' }],
  ])('refuses %s', (_name, fields) => {
    expect(parse(fields)).toBeNull()
  })

  it('refuses half a surrogate pair, and a file', () => {
    const broken = new FormData()
    broken.get = (name: string) => (name === 'phrase' ? 'a\ud800' : '')
    expect(parseReplacement(broken)).toBeNull()
    const file = new FormData()
    file.set('phrase', new Blob(['Nguyen']))
    file.set('say', '')
    expect(parseReplacement(file)).toBeNull()
  })
})
