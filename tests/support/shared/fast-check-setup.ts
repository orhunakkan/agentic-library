import * as fc from 'fast-check'

/** Fixed default seed so property-based tests are deterministic and replayable across runs. */
export const DEFAULT_FC_SEED = 20261228

const INTEGER_RE = /^-?\d+$/
const POSITIVE_INT_RE = /^[1-9]\d*$/

/** Configures fast-check global seed and run count from `FC_SEED` and `FC_NUM_RUNS`. */
export function configureFastCheck(env: Readonly<Record<string, string | undefined>> = process.env): void {
  const config: fc.GlobalParameters = {}
  const rawSeed = env.FC_SEED?.trim()
  if (rawSeed !== 'random') {
    config.seed = rawSeed && INTEGER_RE.test(rawSeed) ? Number(rawSeed) : DEFAULT_FC_SEED
  }
  const rawNumRuns = env.FC_NUM_RUNS?.trim()
  if (rawNumRuns && POSITIVE_INT_RE.test(rawNumRuns)) {
    config.numRuns = Number(rawNumRuns)
  }
  fc.configureGlobal(config)
}

configureFastCheck()
