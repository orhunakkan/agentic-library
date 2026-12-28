import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkSpecs,
  discoverSpecs,
  ensureTlaJar,
  extractStateCount,
  type RunTlcFn,
  sha256File,
} from '../specs/check.ts'

function sha256Hex(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex')
}

describe('tests/specs/check.ts', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'folio-spec-check-test-'))
    tempDirs.push(dir)
    return dir
  }

  describe('ensureTlaJar SHA-256 verification', () => {
    it('accepts an existing cached jar when its SHA-256 matches', async () => {
      const dir = tempDir()
      const jarPath = join(dir, 'tla2tools.jar')
      const payload = Buffer.from('pinned-tla-jar-bytes')
      writeFileSync(jarPath, payload)

      let fetched = false
      const resolved = await ensureTlaJar({
        jarPath,
        expectedSha256: sha256Hex(payload),
        fetchImpl: async () => {
          fetched = true
          return new Response(payload)
        },
      })

      expect(resolved).toBe(jarPath)
      expect(fetched).toBe(false)
      expect(sha256File(jarPath)).toBe(sha256Hex(payload))
    })

    it('refuses a cached jar whose SHA-256 does not match', async () => {
      const dir = tempDir()
      const jarPath = join(dir, 'tla2tools.jar')
      writeFileSync(jarPath, 'corrupted-jar')

      await expect(
        ensureTlaJar({
          jarPath,
          expectedSha256: sha256Hex('expected-jar'),
        }),
      ).rejects.toThrow(/failed SHA-256 verification/)
    })

    it('downloads to a temp file, verifies SHA-256, and atomically moves into place', async () => {
      const dir = tempDir()
      const jarPath = join(dir, 'nested/tla2tools.jar')
      const payload = Buffer.from('fresh-tla-jar-bytes')

      const resolved = await ensureTlaJar({
        jarPath,
        url: 'https://example.test/tla2tools.jar',
        expectedSha256: sha256Hex(payload),
        fetchImpl: async () => new Response(payload, { status: 200 }),
      })

      expect(resolved).toBe(jarPath)
      expect(existsSync(jarPath)).toBe(true)
      expect(sha256File(jarPath)).toBe(sha256Hex(payload))
      expect(readdirSync(join(dir, 'nested'))).toEqual(['tla2tools.jar'])
    })

    it('deletes the downloaded temp file and rejects on SHA-256 mismatch', async () => {
      const dir = tempDir()
      const jarPath = join(dir, 'cache/tla2tools.jar')

      await expect(
        ensureTlaJar({
          jarPath,
          url: 'https://example.test/tla2tools.jar',
          expectedSha256: sha256Hex('expected-jar'),
          fetchImpl: async () => new Response('wrong-bytes', { status: 200 }),
        }),
      ).rejects.toThrow(/failed SHA-256 verification/)

      expect(existsSync(jarPath)).toBe(false)
      expect(readdirSync(join(dir, 'cache'))).toEqual([])
    })
  })

  describe('discoverSpecs', () => {
    it('discovers specs with sibling configs sorted deterministically', () => {
      const dir = tempDir()
      for (const [folder, moduleName] of [
        ['sync', 'Sync'],
        ['deploy-poller', 'DeployPoller'],
        ['task-scheduler', 'TaskScheduler'],
      ] as const) {
        const folderPath = join(dir, folder)
        mkdirSync(folderPath, { recursive: true })
        writeFileSync(join(folderPath, `${moduleName}.tla`), `---- MODULE ${moduleName} ----\n====\n`)
        writeFileSync(join(folderPath, `${moduleName}.cfg`), 'SPECIFICATION Spec\n')
      }

      const discovered = discoverSpecs(dir)
      expect(discovered.map((spec) => spec.name)).toEqual([
        'deploy-poller/DeployPoller',
        'sync/Sync',
        'task-scheduler/TaskScheduler',
      ])
    })

    it('fails when a .tla file lacks its sibling .cfg', () => {
      const dir = tempDir()
      const folderPath = join(dir, 'sync')
      mkdirSync(folderPath, { recursive: true })
      writeFileSync(join(folderPath, 'Sync.tla'), '---- MODULE Sync ----\n====\n')

      expect(() => discoverSpecs(dir)).toThrow(/missing its sibling config/)
    })

    it('fails when no specs exist under the directory', () => {
      const dir = tempDir()
      expect(() => discoverSpecs(dir)).toThrow(/No TLA\+ specs found/)
    })
  })

  describe('checkSpecs execution and exit propagation', () => {
    it('extracts TLC state counts, prints pass summaries, and cleans up metadirs', async () => {
      const dir = tempDir()
      const specsDir = join(dir, 'specs')
      const syncDir = join(specsDir, 'sync')
      mkdirSync(syncDir, { recursive: true })
      writeFileSync(join(syncDir, 'Sync.tla'), '---- MODULE Sync ----\n====\n')
      writeFileSync(join(syncDir, 'Sync.cfg'), 'SPECIFICATION Spec\n')

      const jarPath = join(dir, 'tla2tools.jar')
      const jarBytes = Buffer.from('jar-content')
      writeFileSync(jarPath, jarBytes)

      const seenMetadirs: string[] = []
      const runTlcImpl: RunTlcFn = async (_spec, _jar, metadir) => {
        seenMetadirs.push(metadir)
        expect(existsSync(metadir)).toBe(true)
        return {
          exitCode: 0,
          output:
            'Model checking completed. No error has been found.\n420 states generated, 128 distinct states found, 0 states left on queue.\n',
        }
      }

      const logs: string[] = []
      const errors: string[] = []
      const exitCode = await checkSpecs({
        specsDir,
        jarPath,
        expectedSha256: sha256Hex(jarBytes),
        runTlcImpl,
        log: (line) => logs.push(line),
        errorLog: (line) => errors.push(line),
      })

      expect(exitCode).toBe(0)
      expect(errors).toEqual([])
      expect(logs).toEqual([
        expect.stringMatching(/^PASS sync\/Sync \(420 states generated, 128 distinct states found/),
      ])
      expect(seenMetadirs).toHaveLength(1)
      expect(existsSync(seenMetadirs[0] as string)).toBe(false)
      expect(extractStateCount('no match')).toBeNull()
    })

    it('propagates a non-zero exit code and prints the counterexample trace when TLC fails', async () => {
      const dir = tempDir()
      const specsDir = join(dir, 'specs')
      for (const [folder, moduleName] of [
        ['alpha', 'Alpha'],
        ['beta', 'Beta'],
      ] as const) {
        const folderPath = join(specsDir, folder)
        mkdirSync(folderPath, { recursive: true })
        writeFileSync(join(folderPath, `${moduleName}.tla`), `---- MODULE ${moduleName} ----\n====\n`)
        writeFileSync(join(folderPath, `${moduleName}.cfg`), 'SPECIFICATION Spec\n')
      }

      const jarPath = join(dir, 'tla2tools.jar')
      const jarBytes = Buffer.from('jar-content')
      writeFileSync(jarPath, jarBytes)

      const runTlcImpl: RunTlcFn = async (spec) => {
        if (spec.name === 'alpha/Alpha') {
          return {
            exitCode: 12,
            output: 'Error: Invariant NoOlderOverwrite is violated.\nState 1: <Initial predicate>\n',
          }
        }
        return {
          exitCode: 0,
          output: '10 states generated, 5 distinct states found, 0 states left on queue.\n',
        }
      }

      const logs: string[] = []
      const errors: string[] = []
      const exitCode = await checkSpecs({
        specsDir,
        jarPath,
        expectedSha256: sha256Hex(jarBytes),
        runTlcImpl,
        log: (line) => logs.push(line),
        errorLog: (line) => errors.push(line),
      })

      expect(exitCode).toBe(12)
      expect(errors.join('\n')).toContain('FAIL alpha/Alpha (exit 12')
      expect(errors.join('\n')).toContain('Invariant NoOlderOverwrite is violated.')
      expect(logs).toEqual([expect.stringMatching(/^PASS beta\/Beta/)])
    })
  })
})
