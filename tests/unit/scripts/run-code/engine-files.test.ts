import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ENGINES } from '~/shared/run-code/engines.ts'
import { closureEntries, PYTHON_PACKAGES } from '~/shared/run-code/python-packages.ts'
import { copyEngineFiles } from '../../../../scripts/run-code/engine-files.ts'
import { installedLock } from '../../../../scripts/run-code/fetch-packages.ts'

const WHEELS = closureEntries(installedLock(), PYTHON_PACKAGES).map((entry) => entry.file_name)

describe('copyEngineFiles', () => {
  let dir = ''
  let cache = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'engine-files-'))
    cache = mkdtempSync(join(tmpdir(), 'engine-cache-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(cache, { recursive: true, force: true })
  })

  /** Stands in for the download, which `fetch-packages.test.ts` covers: it puts each wheel in the cache. */
  const fillCache = vi.fn(async () => {
    for (const wheel of WHEELS) writeFileSync(join(cache, wheel), `wheel ${wheel}`)
  })

  it('copies every listed file under its served name, and each wheel beside Pyodide’s', async () => {
    const listed = Object.values(ENGINES).flatMap((e) => Object.keys(e.files).map((name) => join(e.dir, name)))
    const wheels = WHEELS.map((wheel) => join(ENGINES.python.dir, wheel))

    expect(await copyEngineFiles(dir, { cacheDir: cache, fetchPackages: fillCache })).toBe(
      listed.length + wheels.length,
    )

    expect(fillCache).toHaveBeenCalledWith(expect.anything(), PYTHON_PACKAGES, cache)
    for (const file of [...listed, ...wheels])
      expect([file, existsSync(join(dir, 'run-code', file))]).toEqual([file, true])
    const [first] = WHEELS
    expect(readFileSync(join(dir, 'run-code', ENGINES.python.dir, first ?? ''), 'utf8')).toBe(`wheel ${first}`)
  })

  it('writes a lock with only the packages Folio serves', async () => {
    await copyEngineFiles(dir, { cacheDir: cache, fetchPackages: fillCache })

    const lock = JSON.parse(readFileSync(join(dir, 'run-code', ENGINES.python.dir, 'pyodide-lock.json'), 'utf8'))
    expect(Object.keys(lock.packages).sort()).toEqual([
      'contourpy',
      'cycler',
      'fonttools',
      'kiwisolver',
      'matplotlib',
      'mpmath',
      'numpy',
      'packaging',
      'pandas',
      'pillow',
      'pyparsing',
      'python-dateutil',
      'pytz',
      'six',
      'sympy',
    ])
    expect(lock.info).toEqual(installedLock().info)
  })

  it('fails, naming the wheel, when one isn’t in the cache after fetching', async () => {
    await expect(copyEngineFiles(dir, { cacheDir: cache, fetchPackages: async () => {} })).rejects.toThrow(
      `${WHEELS[0]} is missing from ${cache}`,
    )
  })

  it('fails when the download does, as on a hash mismatch', async () => {
    const mismatch = async () => {
      throw new Error('numpy-2.4.6.whl: the SHA-256 is 00, not the lock’s ff')
    }
    await expect(copyEngineFiles(dir, { cacheDir: cache, fetchPackages: mismatch })).rejects.toThrow(
      'numpy-2.4.6.whl: the SHA-256 is 00',
    )
  })

  it('fails, naming the file, when a package doesn’t have it', async () => {
    await expect(
      copyEngineFiles(dir, { modules: join(dir, 'no-modules'), cacheDir: cache, fetchPackages: fillCache }),
    ).rejects.toThrow('pyodide/pyodide.mjs is missing')
  })
})
