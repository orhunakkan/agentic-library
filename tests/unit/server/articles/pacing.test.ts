import { beforeEach, describe, expect, it } from 'vitest'
import { enter, enterBy, IN_FLIGHT_MAX, resetPacing } from '~/server/articles/pacing'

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

describe('enterBy', () => {
  const fill = () => Array.from({ length: IN_FLIGHT_MAX.read }, () => enter('read'))

  it('waits for a place, and takes the first one given back', async () => {
    const places = fill()
    const waiting = enterBy('read', AbortSignal.timeout(5_000))
    setTimeout(() => places[0]?.(), 20)
    const release = await waiting
    expect(release).not.toBeNull()
    expect(enter('read')).toBeNull()
  })

  it('answers null once its time is up, or when it was up already', async () => {
    fill()
    expect(await enterBy('read', AbortSignal.timeout(50))).toBeNull()
    expect(await enterBy('read', AbortSignal.abort())).toBeNull()
    resetPacing()
    expect(await enterBy('read', AbortSignal.abort())).toBeNull()
  })
})
