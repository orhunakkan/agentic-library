import { describe, expect, it } from 'vitest'
import { parseXrayBody, xrayEndpoint } from '~/shared/xray/contract'
import { NAME_MAX } from '~/shared/xray/limits'

const position = { chapter: 'chapter-3', page: 2 }

describe('parseXrayBody', () => {
  it.each(['view', 'build', 'delete'] as const)('reads %s at a position', (action) => {
    expect(parseXrayBody({ position, action })).toEqual({ position, action })
  })

  it('reads a build of the current chapter up to the page', () => {
    expect(parseXrayBody({ position, action: 'build', scope: 'current' })).toEqual({
      position,
      action: 'build',
      scope: 'current',
    })
  })

  it('reads mentions with a trimmed name', () => {
    expect(parseXrayBody({ position, action: 'mentions', name: '  Mr.  Darcy ' })).toEqual({
      position,
      action: 'mentions',
      name: 'Mr. Darcy',
    })
  })

  it.each([
    ['no position', { action: 'view' }],
    ['a bad position', { position: { chapter: '', page: 0 }, action: 'view' }],
    ['an unknown action', { position, action: 'rebuild' }],
    ['an extra field', { position, action: 'view', model: 'claude-opus-5-5' }],
    ['a name with another action', { position, action: 'view', name: 'Darcy' }],
    ['a name with a build', { position, action: 'build', name: 'Darcy' }],
    ['mentions without a name', { position, action: 'mentions' }],
    ['an empty name', { position, action: 'mentions', name: '   ' }],
    ['a name too long', { position, action: 'mentions', name: 'x'.repeat(NAME_MAX + 1) }],
    ['a name that isn’t text', { position, action: 'mentions', name: 7 }],
    ['not an object', 'view'],
    ['a scope with another action', { position, action: 'view', scope: 'current' }],
    ['an unknown scope', { position, action: 'build', scope: 'book' }],
  ])('refuses %s', (_, value) => {
    expect(parseXrayBody(value)).toBeNull()
  })
})

describe('xrayEndpoint', () => {
  it('posts to the book’s X-Ray path, its slug encoded', () => {
    expect(xrayEndpoint('pride-and-prejudice').path).toBe('/account/xray/pride-and-prejudice')
    expect(xrayEndpoint('a/b').path).toBe('/account/xray/a%2Fb')
    expect(xrayEndpoint('emma').parse({ position, action: 'view' })).toEqual({ position, action: 'view' })
  })
})
