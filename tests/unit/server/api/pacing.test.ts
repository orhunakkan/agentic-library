import { beforeEach, describe, expect, it } from 'vitest'
import { resetApiPacing, takeApiRead } from '~/server/api/pacing'
import { API_READ_LIMIT } from '~/server/rate-limit'

beforeEach(resetApiPacing)

describe('takeApiRead', () => {
  it('allows 600 reads an hour per reader', () => {
    expect(API_READ_LIMIT).toEqual({ max: 600, windowMs: 60 * 60_000, blockMs: 0 })
  })

  it('lets a reader read up to the limit, then says when the next read is allowed', () => {
    const start = 1_000_000
    for (let i = 0; i < API_READ_LIMIT.max; i++) expect(takeApiRead(1, start + i)).toBeNull()
    expect(takeApiRead(1, start + 1000)).toEqual(new Date(start + API_READ_LIMIT.windowMs))
  })

  it('counts each reader on their own', () => {
    const start = 1_000_000
    for (let i = 0; i < API_READ_LIMIT.max; i++) takeApiRead(1, start + i)
    expect(takeApiRead(2, start + 1000)).toBeNull()
  })

  it('lets a read through again as the oldest one leaves the hour, and a refused read doesn’t count', () => {
    const start = 1_000_000
    for (let i = 0; i < API_READ_LIMIT.max; i++) takeApiRead(1, start + i)
    expect(takeApiRead(1, start + 5000)).not.toBeNull()
    expect(takeApiRead(1, start + API_READ_LIMIT.windowMs)).toBeNull()
    expect(takeApiRead(1, start + API_READ_LIMIT.windowMs)).toEqual(new Date(start + 1 + API_READ_LIMIT.windowMs))
  })
})
