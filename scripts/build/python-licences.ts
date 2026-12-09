import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ENGINES } from '../../src/shared/run-code/engines.ts'
import type { LockPackage } from '../../src/shared/run-code/python-packages.ts'
import type { PackageNotice } from './third-party-notices.ts'

/**
 * The Python packages served to browsers beside Pyodide, for the notices file. They aren't npm packages, so their
 * licence texts are vendored under `scripts/build/licences/python/<name>-<version>/`, each file taken from the
 * `.dist-info` of the exact wheel the lock names, at the path the wheel's `License-File` gives it. Each licence is
 * the wheel's own `License-Expression`, or what its licence file says where its metadata has none.
 */
export interface PythonLicence {
  version: string
  licence: string
  /** Each licence file, by its path in the wheel's `.dist-info`. */
  files: readonly string[]
}

export const PYTHON_LICENCES: Readonly<Record<string, PythonLicence>> = {
  mpmath: { version: '1.4.1', licence: 'BSD-3-Clause', files: ['LICENSE'] },
  numpy: {
    version: '2.4.6',
    licence: 'BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0',
    files: [
      'LICENSE.txt',
      'numpy/_core/include/numpy/libdivide/LICENSE.txt',
      'numpy/_core/src/common/pythoncapi-compat/COPYING',
      'numpy/_core/src/highway/LICENSE',
      'numpy/_core/src/multiarray/dragon4_LICENSE.txt',
      'numpy/_core/src/npysort/x86-simd-sort/LICENSE.md',
      'numpy/_core/src/umath/svml/LICENSE',
      'numpy/fft/pocketfft/LICENSE.md',
      'numpy/linalg/lapack_lite/LICENSE.txt',
      'numpy/ma/LICENSE',
      'numpy/random/LICENSE.md',
      'numpy/random/src/distributions/LICENSE.md',
      'numpy/random/src/mt19937/LICENSE.md',
      'numpy/random/src/pcg64/LICENSE.md',
      'numpy/random/src/philox/LICENSE.md',
      'numpy/random/src/sfc64/LICENSE.md',
      'numpy/random/src/splitmix64/LICENSE.md',
    ],
  },
  pandas: { version: '3.0.2', licence: 'BSD-3-Clause', files: ['LICENSE'] },
  'python-dateutil': { version: '2.9.0.post0', licence: 'Apache-2.0 AND BSD-3-Clause', files: ['LICENSE'] },
  pytz: { version: '2026.1.post1', licence: 'MIT', files: ['LICENSE.txt'] },
  six: { version: '1.17.0', licence: 'MIT', files: ['LICENSE'] },
  sympy: { version: '1.14.0', licence: 'BSD-3-Clause', files: ['LICENSE', 'AUTHORS'] },
}

const LICENCES_DIR = fileURLToPath(new URL('./licences/python/', import.meta.url))

/** A notice for each served package. Throws when one has no entry at the lock's version, so an upgrade can't ship one unlisted. */
export function pythonNotices(
  entries: readonly LockPackage[],
  licences: Readonly<Record<string, PythonLicence>> = PYTHON_LICENCES,
  dir = LICENCES_DIR,
): PackageNotice[] {
  return entries.map(({ name, version }) => {
    const known = Object.hasOwn(licences, name) ? licences[name] : undefined
    if (known?.version !== version)
      throw new Error(
        `${name} ${version} is served to browsers but has no entry at that version in scripts/build/python-licences.ts. ` +
          'Add its licence, with the texts from its wheel’s .dist-info.',
      )
    return {
      name,
      version,
      licence: known.licence,
      texts: known.files.map((file) => ({
        file: `${file} (from the wheel)`,
        text: readFileSync(join(dir, `${name}-${version}`, file), 'utf8'),
      })),
      note: `A Python package, served as the wheel Pyodide ${ENGINES.python.version} built. Source: https://pypi.org/project/${name}/${version}/`,
    }
  })
}
