import { describe, expect, it } from 'vitest'
import { LATE_AFTER_INTERVALS, taskHealth } from '~/shared/system/tasks'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const NOW = new Date('2026-12-10T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()

describe('taskHealth', () => {
  it('is waiting for a task that hasn’t run yet, or whose first run hasn’t ended', () => {
    expect(taskHealth(HOUR, null, NOW)).toBe('waiting')
    expect(taskHealth(HOUR, { lastSucceededAt: null, lastFailedAt: null, runs: 1 }, NOW)).toBe('waiting')
  })

  it('is ok while the last success is within three intervals', () => {
    expect(LATE_AFTER_INTERVALS).toBe(3)
    expect(taskHealth(HOUR, { lastSucceededAt: ago(HOUR), lastFailedAt: null, runs: 4 }, NOW)).toBe('ok')
    expect(taskHealth(HOUR, { lastSucceededAt: ago(3 * HOUR), lastFailedAt: null, runs: 4 }, NOW)).toBe('ok')
  })

  it('is late once three intervals pass with no success', () => {
    expect(taskHealth(HOUR, { lastSucceededAt: ago(3 * HOUR + 1), lastFailedAt: null, runs: 4 }, NOW)).toBe('late')
    expect(taskHealth(2 * 60 * 1000, { lastSucceededAt: ago(HOUR), lastFailedAt: null, runs: 40 }, NOW)).toBe('late')
  })

  it('is failing, not late, for a task that has failed and never succeeded', () => {
    expect(taskHealth(HOUR, { lastSucceededAt: null, lastFailedAt: ago(MINUTE), runs: 1 }, NOW)).toBe('failing')
  })
})
