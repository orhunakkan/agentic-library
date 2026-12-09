import { describe, expect, it } from 'vitest'
import type { RunStatus } from '~/client/features/run-code/run-messages'
import { isSessionLang, keepsFrame, SESSION_IDLE_LIMIT } from '~/client/features/run-code/run-session'
import type { RunLang } from '~/shared/run-code/langs'

describe('the run session’s rules', () => {
  it('keeps state for Python and SQL, and never for JavaScript or TypeScript', () => {
    const langs: RunLang[] = ['javascript', 'typescript', 'python', 'sql']
    expect(langs.filter(isSessionLang)).toEqual(['python', 'sql'])
  })

  it('keeps the frame when a run ends by itself, and ends it when the run was cut off or failed', () => {
    const statuses: RunStatus[] = [
      'done',
      'error',
      'packages_failed',
      'packages_timeout',
      'timeout',
      'stopped',
      'capped',
      'engine_failed',
      'failed',
      'restarted',
    ]
    expect(statuses.filter(keepsFrame)).toEqual(['done', 'error', 'packages_failed'])
  })

  it('ends a frame after 30 minutes without a run', () => {
    expect(SESSION_IDLE_LIMIT).toBe(30 * 60 * 1000)
  })
})
