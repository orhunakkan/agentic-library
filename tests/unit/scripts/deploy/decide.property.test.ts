import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  type CiState,
  decide,
  type Environment,
  isFullSha,
  newestOf,
  type RelationToMain,
  readDeployRecord,
  recordFacts,
  type ShaFacts,
  type WaitingRequest,
} from '../../../../scripts/deploy/decide.ts'
import { assertProperty } from '../../../support/shared/arbitraries'

const SHA_POOL = [
  '1111111111111111111111111111111111111111',
  '2222222222222222222222222222222222222222',
  '3333333333333333333333333333333333333333',
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  '0123456789abcdef0123456789abcdef01234567',
] as const

const HEX_CHARS = [...'0123456789abcdef']

const fullShaArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...SHA_POOL) },
  { weight: 1, arbitrary: fc.string({ unit: fc.constantFrom(...HEX_CHARS), minLength: 40, maxLength: 40 }) },
)

const invalidShaArb: fc.Arbitrary<string> = fc.constantFrom(
  '',
  'main',
  'abc123',
  'A'.repeat(40),
  `${'a'.repeat(39)}g`,
  `${'a'.repeat(41)}`,
)

const shaArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 5, arbitrary: fullShaArb },
  { weight: 1, arbitrary: invalidShaArb },
)

const environmentArb: fc.Arbitrary<Environment> = fc.constantFrom('dev', 'production')
const ciStateArb: fc.Arbitrary<CiState> = fc.constantFrom('passed', 'pending', 'failed')
const relationToMainArb: fc.Arbitrary<RelationToMain> = fc.constantFrom(
  'identical',
  'behind',
  'ahead',
  'diverged',
  null,
)

const waitingRequestsArb: fc.Arbitrary<WaitingRequest[]> = fc
  .uniqueArray(fc.integer({ min: 1, max: 500 }), { minLength: 0, maxLength: 8 })
  .chain((ids) =>
    fc
      .array(shaArb, { minLength: ids.length, maxLength: ids.length })
      .map((shas) => ids.map((id, index) => ({ id, sha: shas[index] as string }))),
  )

const deployRecordLineArb: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .record({
        environment: environmentArb,
        sha: fullShaArb,
        deployment: fc.integer({ min: 1, max: 500 }),
      })
      .map((entry) => JSON.stringify(entry)),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      '',
      'not-json',
      'null',
      '[]',
      JSON.stringify({ environment: 'staging', sha: SHA_POOL[0] }),
      JSON.stringify({ environment: 'dev', sha: 'main' }),
    ),
  },
)

const scenarioArb = fc
  .record({
    environment: environmentArb,
    waiting: waitingRequestsArb,
    ci: ciStateArb,
    relationToMain: relationToMainArb,
    recordLines: fc.array(deployRecordLineArb, { minLength: 0, maxLength: 8 }),
    includeTornLine: fc.boolean(),
    tornCutRatio: fc.integer({ min: 1, max: 9 }),
  })
  .map((scenario) => {
    const newest = newestOf(scenario.waiting)
    const tornSha = newest && isFullSha(newest.sha) ? newest.sha : SHA_POOL[0]
    const fullTornLine = JSON.stringify({ environment: 'dev', sha: tornSha, deployment: 999 })
    const cutAt = Math.max(1, Math.floor((fullTornLine.length * scenario.tornCutRatio) / 10))
    const tornLine = fullTornLine.slice(0, cutAt)
    const lines = scenario.includeTornLine ? [...scenario.recordLines, tornLine] : scenario.recordLines
    return {
      ...scenario,
      recordText: lines.join('\n'),
    }
  })

describe('deploy poller decision invariants (DeployPoller.tla)', () => {
  it('enforces OnlyGreenMainDeploys, ProdRequiresDevRecord, NoStaleSupersedeDeploy and determinism', async () => {
    await assertProperty(
      fc.property(scenarioArb, ({ environment, waiting, ci, relationToMain, recordText }) => {
        const record = readDeployRecord(recordText)
        const newest = newestOf(waiting)
        const facts: ShaFacts | null =
          newest && isFullSha(newest.sha)
            ? {
                sha: newest.sha,
                relationToMain,
                ci,
                ...recordFacts(record, environment, newest.sha),
              }
            : null

        const actions = decide(environment, waiting, facts)
        const repeated = decide(environment, waiting, facts)
        expect(repeated).toEqual(actions)

        if (waiting.length === 0) {
          expect(actions).toEqual([])
          return
        }

        expect(newest).not.toBeNull()
        const newestId = (newest as WaitingRequest).id

        /** Every waiting request appears exactly once in the action list. */
        expect(actions).toHaveLength(waiting.length)
        expect(new Set(actions.map((action) => action.id))).toEqual(new Set(waiting.map((request) => request.id)))

        for (const action of actions) {
          if (action.id !== newestId) {
            /** NoStaleSupersedeDeploy: older requests are always superseded and never deployed. */
            expect(action).toEqual({ kind: 'supersede', id: action.id })
          }

          if (action.kind === 'deploy') {
            /** OnlyGreenMainDeploys: deployed commit is a valid full SHA on main with passing CI. */
            expect(action.id).toBe(newestId)
            expect(isFullSha(action.sha)).toBe(true)
            expect(facts).not.toBeNull()
            expect(facts?.relationToMain === 'identical' || facts?.relationToMain === 'behind').toBe(true)
            expect(facts?.ci).toBe('passed')

            /** ProdRequiresDevRecord: production never deploys without a complete dev entry in deployed.jsonl. */
            if (environment === 'production') {
              expect(facts?.devSucceeded).toBe(true)
              expect(record.some((entry) => entry.environment === 'dev' && entry.sha === action.sha)).toBe(true)
            }
          }
        }
      }),
    )
  })
})
