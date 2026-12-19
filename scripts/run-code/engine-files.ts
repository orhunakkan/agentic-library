import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ENGINES, PYODIDE_LOCK, RUN_CODE_PREFIX } from '../../src/shared/run-code/engines.ts'
import {
  closureEntries,
  PYTHON_PACKAGES,
  type PyodideLock,
  trimLock,
} from '../../src/shared/run-code/python-packages.ts'
import { fetchPackages, installedLock, packagesCacheDir } from './fetch-packages.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))

export interface EngineFileOptions {
  /** Where the engines' npm packages are. */
  modules?: string
  /** Where the Python wheels are kept between builds. */
  cacheDir?: string
  /** Puts every wheel of the named packages in the cache, checked, or throws. */
  fetchPackages?: (lock: PyodideLock, names: readonly string[], dir: string) => Promise<unknown>
}

function copyEngine(engine: (typeof ENGINES)[keyof typeof ENGINES], modules: string, target: string): number {
  const dir = join(target, engine.dir)
  mkdirSync(dir, { recursive: true })
  let count = 0
  for (const [name, file] of Object.entries(engine.files)) {
    const source = join(modules, engine.package, file)
    if (!existsSync(source)) throw new Error(`${engine.package}/${file} is missing`)
    if (engine === ENGINES.python && name === PYODIDE_LOCK) continue
    copyFileSync(source, join(dir, name))
    count++
  }
  return count
}

/**
 * Copies the engines' files into the client build under `/run-code/`: each listed file from its npm package, Pyodide's
 * lock cut to the Python packages Folio serves, and those packages' wheels, fetched into the cache first if missing.
 * Returns how many files it wrote.
 */
export async function copyEngineFiles(clientDir: string, options: EngineFileOptions = {}): Promise<number> {
  const {
    modules = join(root, 'node_modules'),
    cacheDir = packagesCacheDir(),
    fetchPackages: fetchInto = fetchPackages,
  } = options
  const target = join(clientDir, RUN_CODE_PREFIX)
  rmSync(target, { recursive: true, force: true })
  let count = 0
  for (const engine of Object.values(ENGINES)) count += copyEngine(engine, modules, target)
  const lock = installedLock(modules)
  const pythonDir = join(target, ENGINES.python.dir)
  writeFileSync(join(pythonDir, PYODIDE_LOCK), JSON.stringify(trimLock(lock, PYTHON_PACKAGES)))
  count++
  await fetchInto(lock, PYTHON_PACKAGES, cacheDir)
  for (const { file_name } of closureEntries(lock, PYTHON_PACKAGES)) {
    const source = join(cacheDir, file_name)
    if (!existsSync(source)) throw new Error(`${file_name} is missing from ${cacheDir}`)
    copyFileSync(source, join(pythonDir, file_name))
    count++
  }
  return count
}

if (import.meta.main) {
  const dir = process.argv[2] ?? join(root, 'dist/client')
  try {
    console.log(`run-code: ${await copyEngineFiles(dir)} engine files`)
  } catch (error) {
    console.error(`run-code: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
