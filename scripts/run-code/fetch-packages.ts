import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ENGINES, PYODIDE_LOCK } from '../../src/shared/run-code/engines.ts'
import {
  closureEntries,
  PYTHON_PACKAGES,
  type PyodideLock,
  parseLock,
} from '../../src/shared/run-code/python-packages.ts'
import { type DownloadOptions, fetchVerified } from '../lib/verified-download.ts'

/**
 * Fetches the wheels of the Python packages Folio serves (`PYTHON_PACKAGES` and their dependencies) from Pyodide's
 * CDN into `.cache/run-code/pyodide-<version>/`, each checked against the SHA-256 in the lock that ships with the
 * `pyodide` npm package. `pnpm run-code:fetch` runs it, and so does `pnpm build` through `copyEngineFiles`.
 */

const root = fileURLToPath(new URL('../../', import.meta.url))

export const packagesUrl = (version: string) => `https://cdn.jsdelivr.net/pyodide/v${version}/full/`

/** Where the wheels are kept between builds. `.cache/` is git-ignored and left out of Docker builds. */
export const packagesCacheDir = (projectRoot = root) => join(projectRoot, '.cache/run-code', ENGINES.python.dir)

/** The lock in the installed `pyodide` package, parsed. */
export function installedLock(modules = join(root, 'node_modules')): PyodideLock {
  const path = join(modules, ENGINES.python.package, PYODIDE_LOCK)
  return parseLock(JSON.parse(readFileSync(path, 'utf8')))
}

export interface PackageOutcome {
  file: string
  outcome: 'kept' | 'fetched'
}

export async function fetchPackages(
  lock: PyodideLock,
  names: readonly string[],
  dir: string,
  options: DownloadOptions = {},
): Promise<PackageOutcome[]> {
  await mkdir(dir, { recursive: true })
  const outcomes: PackageOutcome[] = []
  for (const entry of closureEntries(lock, names)) {
    const outcome = await fetchVerified(
      {
        url: `${packagesUrl(ENGINES.python.version)}${entry.file_name}`,
        path: join(dir, entry.file_name),
        sha256: entry.sha256,
        name: entry.file_name,
        source: 'the lock’s',
      },
      options,
    )
    outcomes.push({ file: entry.file_name, outcome })
  }
  return outcomes
}

if (import.meta.main) {
  const dir = packagesCacheDir()
  try {
    for (const { file, outcome } of await fetchPackages(installedLock(), PYTHON_PACKAGES, dir))
      console.log(`${outcome === 'kept' ? 'kept   ' : 'fetched'} ${file}`)
    console.log(`run-code:fetch: done, in ${dir}`)
  } catch (error) {
    console.error(`run-code:fetch: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
