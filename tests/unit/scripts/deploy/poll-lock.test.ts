import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../../../..')
const POLL_SCRIPT = join(ROOT, 'scripts/deploy/poll.ts')
const LOCK_FILENAME = 'folio-deploy-poll.lock'

async function holdExclusiveFlock(lockPath: string): Promise<() => Promise<void>> {
  const holder: ChildProcess = spawn(
    'flock',
    ['-x', lockPath, process.execPath, '-e', "console.log('LOCKED'); setInterval(() => {}, 10000)"],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )

  await new Promise<void>((resolveLocked, rejectLocked) => {
    let stdout = ''
    let stderr = ''
    holder.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
      if (stdout.includes('LOCKED')) resolveLocked()
    })
    holder.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    holder.on('error', rejectLocked)
    holder.on('exit', (code) => {
      if (!stdout.includes('LOCKED')) {
        rejectLocked(new Error(`flock holder exited early with code ${code}: ${stderr}`))
      }
    })
  })

  return () =>
    new Promise<void>((resolveExit) => {
      if (holder.exitCode !== null || holder.signalCode !== null) {
        resolveExit()
        return
      }
      holder.once('exit', () => resolveExit())
      holder.kill('SIGTERM')
    })
}

describe('deploy poller flock mutual exclusion (SingleActiveDeploy)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('exits 0 cleanly when another poll already holds the exclusive flock', async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), 'folio-deploy-poll-lock-'))
    tempDirs.push(runtimeDir)
    const lockPath = join(runtimeDir, LOCK_FILENAME)
    const releaseLock = await holdExclusiveFlock(lockPath)

    try {
      const env: NodeJS.ProcessEnv = { ...process.env, RUNTIME_DIRECTORY: runtimeDir }
      delete env.FOLIO_DEPLOY_POLL_LOCKED

      const result = spawnSync(process.execPath, [POLL_SCRIPT], {
        cwd: ROOT,
        env,
        encoding: 'utf8',
      })

      expect(result.error).toBeUndefined()
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('another poll is running; this one stops')
    } finally {
      await releaseLock()
    }
  })
})
