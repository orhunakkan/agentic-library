import type { XrayBuildError, XrayState } from '~/shared/xray/contract'
import type { XrayProblem, XrayResult } from './xray-client'

export interface BuildLoop {
  /** How many chapters were missing when the reader pressed Build. */
  missing: number
  /** One build request: up to three chapters, answering the state after them. */
  build: (signal: AbortSignal) => Promise<XrayResult<XrayState>>
  /** Aborted when the reader presses Stop. */
  signal: AbortSignal
  onState: (state: XrayState) => void
  /** Before each request: how many of the chapters are built, and how many there are. */
  onProgress: (done: number, total: number) => void
}

export interface BuildEnd {
  /** Why the build stopped short: null when it finished, or when the reader stopped it. */
  problem: XrayProblem | XrayBuildError | null
  retryAt: string | null
}

/**
 * Sends build requests one after another until no chapter is missing, the reader stops it, or one stops short. A
 * request that builds nothing ends the loop as failed, so it can never send the same request forever.
 */
export async function runBuild(loop: BuildLoop): Promise<BuildEnd> {
  let missing = loop.missing
  while (missing > 0) {
    loop.onProgress(loop.missing - missing, loop.missing)
    const result = await loop.build(loop.signal)
    if (!result.ok)
      return { problem: result.problem === 'stopped' || loop.signal.aborted ? null : result.problem, retryAt: null }
    loop.onState(result.value)
    if (result.value.stopped) return { problem: result.value.stopped.error, retryAt: result.value.stopped.retryAt }
    if (loop.signal.aborted) break
    if (result.value.missing.length >= missing) return { problem: 'failed', retryAt: null }
    missing = result.value.missing.length
  }
  return { problem: null, retryAt: null }
}
