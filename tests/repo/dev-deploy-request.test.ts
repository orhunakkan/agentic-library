import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

/**
 * CI's dev deploy request. The server's poller refuses a request whose CI run has not passed, so the request must not
 * be made while a job that can still fail the run is running. On 2026-12-02, publish-image failed for 752190d on a
 * dropped connection to ghcr.io after the request had gone out, so the poller refused it. Re-running the failed job
 * then passed the run but made no new request, as GitHub re-runs only the failed jobs and the jobs that need them, and
 * the production promotion was refused because dev had never deployed the commit.
 */

interface Job {
  needs?: string | string[]
}

function ciJobs(): Record<string, Job> {
  const workflow: unknown = parse(readFileSync('.github/workflows/ci.yml', 'utf8'))
  return (workflow as { jobs: Record<string, Job> }).jobs
}

const needsOf = (job: Job | undefined) => [job?.needs ?? []].flat()

describe('the dev deploy request', () => {
  it('waits for every other job in the run, so a later failure never leaves a refused request behind', () => {
    const jobs = ciJobs()
    const others = Object.keys(jobs).filter((name) => name !== 'request-dev-deploy')
    expect(needsOf(jobs['request-dev-deploy']).toSorted()).toEqual(others.toSorted())
  })
})
