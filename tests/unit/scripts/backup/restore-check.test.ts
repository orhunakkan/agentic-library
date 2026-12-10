import { describe, expect, it } from 'vitest'
import { restoreAndCompare } from '../../../../scripts/backup/restore-check.ts'
import { BackupError } from '../../../../scripts/backup/steps.ts'

/**
 * A stand-in for running the commands, which records each step and answers the counts, so the order of the drops and
 * the create around a restore is checked without making Postgres checkpoint (the restore itself has an integration
 * test).
 */
function commands(failing?: string) {
  const steps: string[] = []
  const run = async (step: string) => {
    steps.push(step)
    if (step === failing) throw new BackupError(`${step} failed (exit 1): no`)
    return step.startsWith('count') ? '2|3|4|1\n' : ''
  }
  return { steps, run }
}

describe('restoreAndCompare', () => {
  it('drops any scratch database left behind, creates it, restores and counts, then drops it', async () => {
    const { steps, run } = commands()

    const result = await restoreAndCompare('agentic_prod', '/tmp/agentic_prod.dump', {}, run)

    expect(result.problems).toEqual([])
    expect(steps).toEqual([
      'drop agentic_prod_restore_check',
      'create agentic_prod_restore_check',
      'restore agentic_prod',
      'count agentic_prod_restore_check',
      'count agentic_prod',
      'drop agentic_prod_restore_check',
    ])
  })

  it('still drops the scratch database when the restore fails, and passes the failure on', async () => {
    const { steps, run } = commands('restore agentic_prod')

    await expect(restoreAndCompare('agentic_prod', '/tmp/agentic_prod.dump', {}, run)).rejects.toThrow(
      'restore agentic_prod failed',
    )
    expect(steps.at(-1)).toBe('drop agentic_prod_restore_check')
  })
})
