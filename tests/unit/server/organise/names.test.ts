import { describe, expect, it } from 'vitest'
import { pickTags } from '~/server/organise/names'

const MAX = { all: 3, fresh: 1 }

describe('pickTags', () => {
  it('writes each tag as the app stores it, once, and drops what can’t be one', () => {
    expect(pickTags(['#Stoicism', 'stoicism', 'two words', '1984', '', 7, null], ['stoicism'], MAX)).toEqual([
      'stoicism',
    ])
  })

  it('keeps at most so many new tags, and so many in all', () => {
    expect(pickTags(['new', 'newer', 'a', 'b', 'c'], ['a', 'b', 'c'], MAX)).toEqual(['new', 'a', 'b'])
    expect(pickTags(['new', 'a'], ['a'], { all: 3, fresh: 0 })).toEqual(['a'])
  })
})
