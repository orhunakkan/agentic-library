import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

/**
 * The production promotion's check that CI passed for the commit. GitHub's run filters (`head_sha`, `event`,
 * `branch`, `status` and the like) go through a search index that lags behind the runs themselves. On 2026-12-02,
 * `status=success` left out a run that had passed seven minutes before, so both promotions of 8717112 were refused.
 * Later that day, `head_sha` still listed no run for 275c1f4 ten minutes after its run passed, so its promotion was
 * refused too. The check therefore reads the newest runs without any filter and matches each run itself, as the
 * server's poller does.
 */

interface Step {
  name?: string
  run?: string
}

/** The query parameters that send GitHub's runs list through its search index. */
const SEARCH_PARAMETERS = ['actor', 'branch', 'check_suite_id', 'created', 'event', 'head_sha', 'status']

function promotionScript(): string {
  const workflow: unknown = parse(readFileSync('.github/workflows/deploy-prod.yml', 'utf8'))
  const steps = (workflow as { jobs: Record<string, { steps: Step[] }> }).jobs['deploy-prod']?.steps ?? []
  const step = steps.find((candidate) => candidate.name?.startsWith('Check the commit dev tested'))
  if (!step?.run) throw new Error('deploy-prod.yml has no promotion step')
  return step.run
}

/** The query string of each CI runs list the promotion step reads. */
function runQueries(): string[] {
  return [...promotionScript().matchAll(/actions\/workflows\/ci\.yml\/runs\?([^"\s]*)/g)].map((match) => match[1] ?? '')
}

const isSearch = (query: string) => SEARCH_PARAMETERS.some((name) => new URLSearchParams(query).has(name))

describe('the production promotion’s CI check', () => {
  it('reads the newest CI runs without a search filter, which can leave out a run that has passed', () => {
    expect(runQueries().filter((query) => !isSearch(query))).not.toEqual([])
  })

  it('never filters on status, which misses recent runs for longest', () => {
    expect(runQueries()).not.toEqual([])
    for (const query of runQueries()) expect(new URLSearchParams(query).has('status')).toBe(false)
  })

  it('counts only runs of the commit, pushed to main, that completed with success', () => {
    const script = promotionScript()
    expect(script).toContain('.head_sha == env.SHA')
    expect(script).toContain('.event == "push"')
    expect(script).toContain('.head_branch == "main"')
    expect(script).toContain('.conclusion == "success"')
  })
})
