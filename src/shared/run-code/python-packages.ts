import { isObject } from '../lib/json-shape.ts'

/**
 * The Python packages Folio serves beside Pyodide, with every package they depend on. The build fetches their wheels
 * from Pyodide's CDN, checks each against the SHA-256 in the `pyodide-lock.json` that ships with the npm package, and
 * serves them from `/run-code/`, so code running in a book never reaches another site.
 */
export const PYTHON_PACKAGES = ['numpy', 'pandas', 'sympy', 'matplotlib'] as const

/**
 * Each import name of the packages above and their dependencies, to the package that provides it, written out so the
 * page needn't load the lock. A package is named as Pyodide's `loadedPackages` names it, by its entry's `name`, which
 * for `Pillow` isn't the lock's key. `tests/unit/shared/run-code/python-packages.test.ts` checks it against the lock.
 */
export const PYTHON_IMPORTS: Readonly<Record<string, string>> = {
  PIL: 'Pillow',
  contourpy: 'contourpy',
  cycler: 'cycler',
  dateutil: 'python-dateutil',
  fontTools: 'fonttools',
  isympy: 'sympy',
  kiwisolver: 'kiwisolver',
  matplotlib: 'matplotlib',
  mpl_toolkits: 'matplotlib',
  mpmath: 'mpmath',
  numpy: 'numpy',
  packaging: 'packaging',
  pandas: 'pandas',
  pylab: 'matplotlib',
  pyparsing: 'pyparsing',
  pytz: 'pytz',
  six: 'six',
  sympy: 'sympy',
}

/** The fields of a lock entry that Folio relies on. The lock has more, which `trimLock` keeps as they are. */
export interface LockPackage {
  name: string
  version: string
  file_name: string
  sha256: string
  depends: string[]
  imports: string[]
}

/** A parsed lock. Its entries are checked only when Folio uses them, since it lists hundreds Folio never serves. */
export interface PyodideLock {
  info: Record<string, unknown>
  packages: Record<string, unknown>
}

/** A wheel's file name: it becomes a path on disk and in a URL, so nothing that could leave its folder. */
const WHEEL_NAME = /^[A-Za-z0-9_+-][A-Za-z0-9_.+-]*\.whl$/
const SHA256 = /^[0-9a-f]{64}$/

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((name) => typeof name === 'string')

/** Checks a parsed `pyodide-lock.json`'s outline, and throws if it has none. */
export function parseLock(value: unknown): PyodideLock {
  if (!isObject(value) || !isObject(value.info) || !isObject(value.packages))
    throw new Error('pyodide-lock.json has no info or packages')
  return { info: value.info, packages: value.packages }
}

/** One package's entry, checked. Throws, naming it, if the lock lacks it or lists it in a shape Folio can't use. */
export function lockEntry(lock: PyodideLock, key: string): LockPackage {
  const value = Object.hasOwn(lock.packages, key) ? lock.packages[key] : undefined
  if (value === undefined) throw new Error(`${key} isn’t in pyodide-lock.json`)
  const shaped = isObject(value) ? value : {}
  const { name, version, file_name, sha256, depends, imports } = shaped
  if (
    typeof name !== 'string' ||
    typeof version !== 'string' ||
    !isNames(depends) ||
    !isNames(imports) ||
    typeof file_name !== 'string' ||
    !WHEEL_NAME.test(file_name) ||
    file_name.includes('..') ||
    typeof sha256 !== 'string' ||
    !SHA256.test(sha256)
  )
    throw new Error(`pyodide-lock.json lists ${key} in a shape Folio can’t use`)
  return { name, version, file_name, sha256, depends, imports }
}

/** The named packages and every package they depend on, through the lock's `depends`, sorted by key. */
export function packageClosure(lock: PyodideLock, names: readonly string[]): string[] {
  const found = new Set<string>()
  const visit = (key: string) => {
    if (found.has(key)) return
    const entry = lockEntry(lock, key)
    found.add(key)
    for (const dependency of entry.depends) visit(dependency)
  }
  for (const name of names) visit(name)
  return [...found].sort()
}

/** The checked entries of the closure, sorted by key: what the build fetches, serves and lists in the notices. */
export const closureEntries = (lock: PyodideLock, names: readonly string[]): LockPackage[] =>
  packageClosure(lock, names).map((key) => lockEntry(lock, key))

/**
 * The lock as Folio serves it: its `info`, and only the closure's packages, each entry as the lock had it. Pyodide
 * then can't try to fetch a package Folio doesn't serve.
 */
export function trimLock(lock: PyodideLock, names: readonly string[]): PyodideLock {
  const closure = packageClosure(lock, names)
  return { info: lock.info, packages: Object.fromEntries(closure.map((key) => [key, lock.packages[key]])) }
}
