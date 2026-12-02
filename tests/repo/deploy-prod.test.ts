import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

/**
 * The production promotion's check that CI passed for the commit. GitHub's runs API leaves recent runs out when the
 * list is filtered with `status=success`: on 2026-12-02 a run that had passed seven minutes before was missing from
 * it, though the same list without the filter showed it completed with success, so both promotions of that commit
 * were refused. The check lists the commit's runs as the server's poller does, and reads each run's conclusion.
 */

interface Step {
  name?: string
  run?: string
}

function promotionScript(): string {
  const workflow: unknown = parse(readFileSync('.github/workflows/deploy-prod.yml', 'utf8'))
  const steps = (workflow as { jobs: Record<string, { steps: Step[] }> }).jobs['deploy-prod']?.steps ?? []
  const step = steps.find((candidate) => candidate.name?.startsWith('Check the commit dev tested'))
  if (!step?.run) throw new Error('deploy-prod.yml has no promotion step')
  return step.run
}

describe('the production promotion’s CI check', () => {
  it('lists the commit’s runs on main without GitHub’s status filter, which misses recent runs', () => {
    const query = promotionScript()
      .split('\n')
      .find((line) => line.includes('actions/workflows/ci.yml/runs'))
    expect(query).toContain('head_sha=$SHA&event=push&branch=main')
    expect(query).not.toMatch(/[?&]status=/)
  })

  it('counts only runs that completed with success', () => {
    const query = promotionScript()
      .split('\n')
      .find((line) => line.includes('actions/workflows/ci.yml/runs'))
    expect(query).toContain(`select(.conclusion == "success")`)
  })
})
