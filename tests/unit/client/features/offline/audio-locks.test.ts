import { afterEach, describe, expect, it, vi } from 'vitest'
import { audioDownloadsRunning, audioLockName, holdingAudio } from '~/client/features/offline/audio-locks'
import { BOOK_ID } from '../../../../fixtures/private-books'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('audioDownloadsRunning', () => {
  it('names the audiobooks whose download holds its lock, and no other lock', async () => {
    expect(await audioDownloadsRunning()).toEqual(new Set())
    const seen = await holdingAudio(BOOK_ID, () =>
      navigator.locks.request('something-else', () => audioDownloadsRunning()),
    )
    expect(seen).toEqual(new Set([BOOK_ID]))
    expect(await audioDownloadsRunning()).toEqual(new Set())
  })

  it('names none, and runs a download unlocked, where the browser has no Web Locks', async () => {
    vi.stubGlobal('navigator', {})
    expect(await holdingAudio(BOOK_ID, async () => audioDownloadsRunning())).toEqual(new Set())
  })
})

describe('audioLockName', () => {
  it('is the audiobook’s id after a prefix of its own', () => {
    expect(audioLockName(BOOK_ID)).toBe(`folio-audio:${BOOK_ID}`)
  })
})
