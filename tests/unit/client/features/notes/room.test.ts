import { describe, expect, it } from 'vitest'
import { isFull, pageRoom } from '~/client/features/notes/room'
import type { Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_PAGE, MAX_STROKES_PER_PAGE } from '~/shared/notes/limits'

const stroke = (points: number): Stroke => ({
  tool: 'pen',
  color: 'ink',
  width: 'fine',
  points: Array.from({ length: points }, (_, i) => [i, 0, 50]).flat(),
})

describe('pageRoom', () => {
  it('is the whole of both limits on an empty page', () => {
    expect(pageRoom([])).toEqual({ strokes: MAX_STROKES_PER_PAGE, points: MAX_POINTS_PER_PAGE })
  })

  it('takes away the strokes and points already on the page', () => {
    expect(pageRoom([stroke(3), stroke(10)])).toEqual({
      strokes: MAX_STROKES_PER_PAGE - 2,
      points: MAX_POINTS_PER_PAGE - 13,
    })
  })

  it('is none once a limit is reached', () => {
    const full = Array.from({ length: MAX_POINTS_PER_PAGE / 2000 }, () => stroke(2000))
    expect(pageRoom(full).points).toBe(0)
    expect(isFull(pageRoom(full))).toBe(true)
    expect(isFull({ strokes: 0, points: 50 })).toBe(true)
    expect(isFull(pageRoom([stroke(1)]))).toBe(false)
  })
})
