import { describe, expect, it } from 'vitest'
import { sharedLink } from '~/shared/share/shared-link'

describe('sharedLink', () => {
  it('takes a filled url field as it is', () => {
    expect(sharedLink({ url: 'https://a.example/a-long-read' })).toBe('https://a.example/a-long-read')
    expect(sharedLink({ url: 'http://a.example/x', text: 'See https://b.example/y' })).toBe('http://a.example/x')
  })

  it('finds an address inside text, with words around it', () => {
    expect(sharedLink({ text: 'A long read https://a.example/story?id=4 worth your time' })).toBe(
      'https://a.example/story?id=4',
    )
  })

  it('finds an address on its own line', () => {
    expect(sharedLink({ title: 'A long read', text: 'A long read\nhttps://a.example/story\n' })).toBe(
      'https://a.example/story',
    )
  })

  it('looks in the title when the text has no link', () => {
    expect(sharedLink({ title: 'Read this https://a.example/t', text: 'nothing here' })).toBe('https://a.example/t')
  })

  it('leaves out trailing punctuation and closing brackets that aren’t part of the address', () => {
    expect(sharedLink({ text: '(see https://a.example/x)' })).toBe('https://a.example/x')
    expect(sharedLink({ text: 'Read https://a.example/x.' })).toBe('https://a.example/x')
    expect(sharedLink({ text: 'Read https://a.example/x?!' })).toBe('https://a.example/x')
    expect(sharedLink({ text: '“https://a.example/x”' })).toBe('https://a.example/x')
    expect(sharedLink({ text: '«https://a.example/x»,' })).toBe('https://a.example/x')
    expect(sharedLink({ text: "'https://a.example/x';" })).toBe('https://a.example/x')
    expect(sharedLink({ text: '[link](https://a.example/x)]' })).toBe('https://a.example/x')
  })

  it('keeps brackets that are balanced inside the address', () => {
    expect(sharedLink({ text: 'https://en.example/wiki/Folio_(app)' })).toBe('https://en.example/wiki/Folio_(app)')
    expect(sharedLink({ text: '(https://en.example/wiki/Folio_(app))' })).toBe('https://en.example/wiki/Folio_(app)')
    expect(sharedLink({ text: 'https://a.example/x[1]. Next' })).toBe('https://a.example/x[1]')
  })

  it('takes only http and https addresses', () => {
    expect(sharedLink({ url: 'javascript:alert(1)' })).toBeNull()
    expect(sharedLink({ url: 'ftp://a.example/file' })).toBeNull()
    expect(sharedLink({ text: 'ftp://a.example/file' })).toBeNull()
    expect(sharedLink({ url: 'javascript:alert(1)', text: 'or https://a.example/x' })).toBe('https://a.example/x')
  })

  it('takes the first of two addresses', () => {
    expect(sharedLink({ text: 'https://a.example/one and https://b.example/two' })).toBe('https://a.example/one')
  })

  it('finds an address written in capitals', () => {
    expect(sharedLink({ text: 'HTTPS://A.example/x' })).toBe('HTTPS://A.example/x')
  })

  it('answers null when nothing was shared or there is no link', () => {
    expect(sharedLink({})).toBeNull()
    expect(sharedLink({ title: '', text: '', url: '' })).toBeNull()
    expect(sharedLink({ title: 'A quote', text: 'It is a truth universally acknowledged' })).toBeNull()
    expect(sharedLink({ text: 'https://' })).toBeNull()
  })

  it('cuts each field to 2,000 characters before looking', () => {
    const late = `${'a '.repeat(1000)}https://a.example/late`
    expect(sharedLink({ text: late })).toBeNull()
    const long = `https://a.example/${'x'.repeat(3000)}`
    expect(sharedLink({ url: long })).toBe(long.slice(0, 2000))
    expect(sharedLink({ text: long })).toBe(long.slice(0, 2000))
  })
})
