import { describe, expect, it } from 'vitest'
import { detailPairs } from '~/shared/activity/detail'

describe('detailPairs', () => {
  it('lists an event’s detail as keys and values, in the order they were written', () => {
    expect(detailPairs({ via: 'password', attempts: 3, locked: true, until: null })).toEqual([
      ['via', 'password'],
      ['attempts', '3'],
      ['locked', 'true'],
      ['until', 'null'],
    ])
  })

  it('writes a nested value as JSON', () => {
    expect(detailPairs({ filter: { event: 'login.' }, ids: [1, 2] })).toEqual([
      ['filter', '{"event":"login."}'],
      ['ids', '[1,2]'],
    ])
  })

  it('has nothing for detail that isn’t an object', () => {
    expect(detailPairs({})).toEqual([])
    expect(detailPairs(null)).toEqual([])
    expect(detailPairs('text')).toEqual([])
    expect(detailPairs([1, 2])).toEqual([])
  })
})
