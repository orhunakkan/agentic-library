import { describe, expect, it } from 'vitest'
import { clipAt, clipFrom } from '~/client/features/reader/overlay-follow'
import type { OverlayClip } from '~/shared/audiobooks/overlay'

const clip = (episode: string, fromMs: number, toMs: number, pageHref: string, start: number, end: number) =>
  ({ episode, fromMs, toMs, pageHref, start, end }) satisfies OverlayClip

/** A chapter read by two episodes: the end of episode 1, then the start of episode 2, over two pages. */
const CLIPS: OverlayClip[] = [
  clip('1', 50_000, 52_000, '/read/b/one', 0, 10),
  clip('1', 52_000, 54_000, '/read/b/one', 11, 20),
  clip('1', 56_000, 58_000, '/read/b/one', 21, 30),
  clip('2', 0, 3000, '/read/b/one/2', 0, 12),
  clip('2', 3000, 5000, '/read/b/one/2', 13, 25),
]

describe('clipAt', () => {
  it('finds the clip playing at a time in an episode', () => {
    expect(clipAt(CLIPS, '1', 50_000)).toBe(CLIPS[0])
    expect(clipAt(CLIPS, '1', 53_999)).toBe(CLIPS[1])
    expect(clipAt(CLIPS, '2', 0)).toBe(CLIPS[3])
    expect(clipAt(CLIPS, '2', 4000)).toBe(CLIPS[4])
  })

  it('answers the last clip that started in a gap and past the last, so the mark doesn’t flicker', () => {
    expect(clipAt(CLIPS, '1', 55_000)).toBe(CLIPS[1])
    expect(clipAt(CLIPS, '1', 90_000)).toBe(CLIPS[2])
    expect(clipAt(CLIPS, '2', 60_000)).toBe(CLIPS[4])
  })

  it('answers null before the episode’s first clip, and for an episode with none', () => {
    expect(clipAt(CLIPS, '1', 49_999)).toBeNull()
    expect(clipAt(CLIPS, '3', 1000)).toBeNull()
    expect(clipAt([], '1', 0)).toBeNull()
  })

  it('finds the right clip among many', () => {
    const many = Array.from({ length: 1000 }, (_, i) => clip('7', i * 100, i * 100 + 90, '/p', i, i + 1))
    expect(clipAt(many, '7', 54_321)).toBe(many[543])
    expect(clipAt(many, '7', 99_950)).toBe(many[999])
  })
})

describe('clipFrom', () => {
  it('finds the clip that holds an offset on a page', () => {
    expect(clipFrom(CLIPS, '/read/b/one', 0)).toBe(CLIPS[0])
    expect(clipFrom(CLIPS, '/read/b/one', 15)).toBe(CLIPS[1])
    expect(clipFrom(CLIPS, '/read/b/one/2', 24)).toBe(CLIPS[4])
  })

  it('takes the next clip on the page from an offset no clip holds, or the last one before it at the page’s end', () => {
    expect(clipFrom(CLIPS, '/read/b/one', 10)).toBe(CLIPS[1])
    expect(clipFrom(CLIPS, '/read/b/one', 50)).toBe(CLIPS[2])
  })

  it('answers null for a page with no clips', () => {
    expect(clipFrom(CLIPS, '/read/b/two', 0)).toBeNull()
  })
})
