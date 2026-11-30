import { beforeEach, describe, expect, it } from 'vitest'
import { resetPacing, takeSave } from '~/server/notes/pacing.ts'
import { NOTE_SAVE_LIMIT } from '~/server/rate-limit.ts'

beforeEach(resetPacing)

describe('takeSave', () => {
  it('allows 120 saves a minute per reader, refuses the 121st with when the next is allowed, and then allows it', () => {
    expect(NOTE_SAVE_LIMIT).toMatchObject({ max: 120, windowMs: 60_000 })
    const start = 5_000_000
    for (let i = 0; i < 120; i++) expect(takeSave(1, start + i * 100)).toBeNull()
    expect(takeSave(1, start + 20_000)).toEqual(new Date(start + 60_000))
    expect(takeSave(2, start + 20_000)).toBeNull()
    expect(takeSave(1, start + 60_000)).toBeNull()
  })
})
