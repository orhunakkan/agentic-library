import { beforeEach, describe, expect, it } from 'vitest'
import { enter, IN_FLIGHT_MAX, resetPacing } from '~/server/articles/pacing'

beforeEach(() => resetPacing())

describe('enter', () => {
  it('caps the server’s fetches in flight, by kind', () => {
    const pages = Array.from({ length: IN_FLIGHT_MAX.page }, () => enter('page'))
    expect(pages.every(Boolean)).toBe(true)
    expect(enter('page')).toBeNull()
    expect(enter('picture')).not.toBeNull()
    pages[0]?.()
    pages[0]?.()
    const again = enter('page')
    expect(again).not.toBeNull()
    expect(enter('page')).toBeNull()
  })
})
