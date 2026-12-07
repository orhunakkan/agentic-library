import { describe, expect, it } from 'vitest'
import { neighbours } from '~/client/features/player/queue'

const episodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

describe('neighbours', () => {
  it('stays inside the current book', () => {
    expect(neighbours(episodes, 'b')).toEqual({ prev: episodes[0], next: episodes[2] })
  })

  it('has no previous at the first episode and no next at the last', () => {
    expect(neighbours(episodes, 'a').prev).toBeUndefined()
    expect(neighbours(episodes, 'c').next).toBeUndefined()
  })
})
