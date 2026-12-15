import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clipNow, forgetNarration, narratedClips, narratedEbook } from '~/client/features/player/narration'
import type { OverlayClip } from '~/shared/audiobooks/overlay'

const server = vi.hoisted(() => ({ getOverlayClips: vi.fn() }))
vi.mock('~/server/account-functions', () => server)

const clip = (fromMs: number, toMs: number): OverlayClip => ({
  episode: '1',
  fromMs,
  toMs,
  pageHref: '/read/waves/one',
  start: fromMs,
  end: toMs,
})
const CLIPS = [clip(1000, 2000), clip(2500, 4000)]

beforeEach(() => {
  forgetNarration()
  server.getOverlayClips.mockReset().mockResolvedValue({ state: 'ready', clips: CLIPS })
})

describe('narratedClips', () => {
  it('asks once for each episode of each ebook, however often and at once it is asked', async () => {
    const [first, second] = await Promise.all([narratedClips('waves', '1'), narratedClips('waves', '1')])
    expect(first).toEqual({ state: 'ready', clips: CLIPS })
    expect(second).toBe(first)
    expect(await narratedClips('waves', '1')).toBe(first)
    expect(server.getOverlayClips.mock.calls).toEqual([[{ data: { book: 'waves', episode: '1' } }]])
    await narratedClips('waves', '2')
    await narratedClips('emma', '1')
    expect(server.getOverlayClips).toHaveBeenCalledTimes(3)
  })

  it('asks no more for an ebook once the server says it has none', async () => {
    server.getOverlayClips.mockResolvedValueOnce({ state: 'none' })
    expect(await narratedClips('waves', '1')).toEqual({ state: 'none' })
    expect(await narratedClips('waves', '1')).toEqual({ state: 'none' })
    expect(await narratedClips('waves', '2')).toEqual({ state: 'none' })
    expect(server.getOverlayClips).toHaveBeenCalledTimes(1)
    expect(await narratedClips('emma', '1')).toMatchObject({ state: 'ready' })
  })

  it('is unavailable when the request fails, and asks again the next time', async () => {
    server.getOverlayClips.mockRejectedValueOnce(new TypeError('offline'))
    expect(await narratedClips('waves', '1')).toEqual({ state: 'unavailable' })
    server.getOverlayClips.mockResolvedValueOnce({ state: 'unavailable' })
    expect(await narratedClips('waves', '1')).toEqual({ state: 'unavailable' })
    expect(await narratedClips('waves', '1')).toEqual({ state: 'ready', clips: CLIPS })
    expect(server.getOverlayClips).toHaveBeenCalledTimes(3)
  })
})

describe('narratedEbook', () => {
  it('is the book the episode’s page is in, when that isn’t the audiobook itself', () => {
    expect(narratedEbook('/read/waves/one', 'waves-audio')).toBe('waves')
    expect(narratedEbook('/read/waves/one/4', 'waves-audio')).toBe('waves')
    expect(narratedEbook('/read/the-prophet/on-love', 'the-prophet')).toBeNull()
    expect(narratedEbook(null, 'waves-audio')).toBeNull()
    expect(narratedEbook('/library/waves', 'waves-audio')).toBeNull()
  })
})

describe('clipNow', () => {
  it('is the clip being narrated, and none before the first, between two or after the last', () => {
    const at = (ms: number) => clipNow(CLIPS, '1', ms)?.fromMs ?? null
    expect([0, 1000, 1999, 2000, 2499, 2500, 3999, 4000].map(at)).toEqual([
      null,
      1000,
      1000,
      null,
      null,
      2500,
      2500,
      null,
    ])
  })
})
