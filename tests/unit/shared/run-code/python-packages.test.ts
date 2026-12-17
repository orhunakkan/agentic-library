import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  closureEntries,
  lockEntry,
  PYTHON_IMPORTS,
  PYTHON_PACKAGES,
  type PyodideLock,
  packageClosure,
  parseLock,
  trimLock,
} from '~/shared/run-code/python-packages'

const LOCK_FILE = join(import.meta.dirname, '../../../../node_modules/pyodide/pyodide-lock.json')
const installedLock = (): unknown => JSON.parse(readFileSync(LOCK_FILE, 'utf8'))

const CLOSURE = [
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
]

describe('parseLock and lockEntry', () => {
  it('read the lock that ships with the pyodide package', () => {
    const lock = parseLock(installedLock())
    expect(lock.info).toMatchObject({ python: '3.14.2' })
    expect(lockEntry(lock, 'numpy')).toEqual({
      name: 'numpy',
      version: '2.4.6',
      file_name: 'numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl',
      sha256: 'a292c1f5d7d8a2208cd5e94fc467604c131cabcd2fc14fed6eefde121e7fabdf',
      depends: [],
      imports: ['numpy'],
    })
  })

  it('refuse a lock with no outline', () => {
    for (const bad of [null, [], { packages: {} }, { info: {}, packages: [] }])
      expect(() => parseLock(bad), JSON.stringify(bad)).toThrow('pyodide-lock.json has no info or packages')
  })

  it('refuse an entry Folio uses in a shape it can’t, such as a file name that could leave its folder', () => {
    const entry = {
      name: 'six',
      version: '1.17.0',
      file_name: 'six-1.17.0-py2.py3-none-any.whl',
      sha256: 'a'.repeat(64),
      depends: [],
      imports: ['six'],
      install_dir: 'site',
    }
    const lockWith = (six: unknown) => parseLock({ info: {}, packages: { six } })
    const { install_dir: _, ...checked } = entry
    expect(lockEntry(lockWith(entry), 'six')).toEqual(checked)
    for (const bad of [
      'six',
      { ...entry, sha256: 'A'.repeat(64) },
      { ...entry, sha256: 'a'.repeat(63) },
      { ...entry, file_name: '../six-1.17.0-py2.py3-none-any.whl' },
      { ...entry, file_name: '.whl' },
      { ...entry, file_name: 'six/1.17.0.whl' },
      { ...entry, file_name: 'six-1.17.0.zip' },
      { ...entry, depends: 'numpy' },
      { ...entry, depends: [1] },
      { ...entry, imports: undefined },
      { ...entry, version: 1 },
      { ...entry, name: undefined },
    ])
      expect(() => lockEntry(lockWith(bad), 'six'), JSON.stringify(bad)).toThrow(
        'pyodide-lock.json lists six in a shape Folio can’t use',
      )
    expect(() => lockEntry(lockWith(entry), 'constructor')).toThrow('constructor isn’t in pyodide-lock.json')
  })
})

describe('packageClosure', () => {
  it('is numpy, pandas, sympy and matplotlib with every package they depend on, sorted', () => {
    expect(packageClosure(parseLock(installedLock()), PYTHON_PACKAGES)).toEqual(CLOSURE)
  })

  it('names a package the lock doesn’t list', () => {
    const lock: PyodideLock = { info: {}, packages: {} }
    expect(() => packageClosure(lock, ['numpy'])).toThrow('numpy isn’t in pyodide-lock.json')
  })

  it('gives each package’s checked entry, sorted', () => {
    const entries = closureEntries(parseLock(installedLock()), PYTHON_PACKAGES)
    expect(entries.map((entry) => `${entry.name} ${entry.version}`)).toEqual([
      'contourpy 1.3.3',
      'cycler 0.12.1',
      'fonttools 4.62.1',
      'kiwisolver 1.5.0',
      'matplotlib 3.10.8',
      'mpmath 1.4.1',
      'numpy 2.4.6',
      'packaging 26.1',
      'pandas 3.0.2',
      'Pillow 12.2.0',
      'pyparsing 3.3.2',
      'python-dateutil 2.9.0.post0',
      'pytz 2026.1.post1',
      'six 1.17.0',
      'sympy 1.14.0',
    ])
  })
})

describe('trimLock', () => {
  it('keeps the info and only the closure’s packages, each as the lock had it', () => {
    const full = parseLock(installedLock())
    const trimmed = trimLock(full, PYTHON_PACKAGES)
    expect(trimmed.info).toEqual(full.info)
    expect(Object.keys(trimmed.packages).sort()).toEqual(CLOSURE)
    for (const name of CLOSURE) expect(trimmed.packages[name]).toEqual(full.packages[name])
  })
})

describe('PYTHON_IMPORTS', () => {
  it('maps every import name the lock gives the closure to its package’s name, and nothing else', () => {
    const lock = parseLock(installedLock())
    const expected = Object.fromEntries(
      closureEntries(lock, PYTHON_PACKAGES).flatMap((entry) => entry.imports.map((module) => [module, entry.name])),
    )
    expect(PYTHON_IMPORTS).toEqual(expected)
    expect(PYTHON_IMPORTS.dateutil).toBe('python-dateutil')
    /** Pyodide's `loadedPackages`, where the worker looks for it, has the name and not the lock's key, `pillow`. */
    expect(PYTHON_IMPORTS.PIL).toBe('Pillow')
  })
})
