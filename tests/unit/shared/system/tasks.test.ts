import { describe, expect, it } from 'vitest'
import { LATE_AFTER_INTERVALS, taskHealth } from '~/shared/system/tasks'

const HOUR = 60 * 60 * 1000
const NOW = new Date('2026-12-10T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()

describe('taskHealth', () => {
  it('is waiting for a task that hasn’t run yet', () => {
    expect(taskHealth(HOUR, null, NOW)).toBe('waiting')
  })

  it('is ok while the last success is within three intervals', () => {
    expect(LATE_AFTER_INTERVALS).toBe(3)
    expect(taskHealth(HOUR, { lastSucceededAt: ago(HOUR), runs: 4 }, NOW)).toBe('ok')
    expect(taskHealth(HOUR, { lastSucceededAt: ago(3 * HOUR), runs: 4 }, NOW)).toBe('ok')
  })

  it('is late once three intervals pass with no success', () => {
    expect(taskHealth(HOUR, { lastSucceededAt: ago(3 * HOUR + 1), runs: 4 }, NOW)).toBe('late')
    expect(taskHealth(2 * 60 * 1000, { lastSucceededAt: ago(HOUR), runs: 40 }, NOW)).toBe('late')
  })

  it('is late for a task that has run and never succeeded', () => {
    expect(taskHealth(HOUR, { lastSucceededAt: null, runs: 1 }, NOW)).toBe('late')
  })
})
