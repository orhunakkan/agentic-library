import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ENGINES } from '../../src/shared/run-code/engines.ts'
import type { LockPackage } from '../../src/shared/run-code/python-packages.ts'
import type { PackageNotice } from './third-party-notices.ts'

/**
 * The Python packages served to browsers beside Pyodide, for the notices file. They aren't npm packages, so their
 * licence texts are vendored under `scripts/build/licences/python/<name>-<version>/`, each file taken from the
 * `.dist-info` of the exact wheel the lock names, at the path the wheel's `License-File` gives it, save those in
 * `extra`. Each licence is the wheel's own `License-Expression`, or what its licence file says where its metadata has
 * none.
 */
export interface PythonLicence {
  version: string
  licence: string
  /** Each licence file, by its path in the wheel's `.dist-info`. */
  files: readonly string[]
  /**
   * The licences of fonts and compiled-in code that the wheel holds but its `.dist-info` leaves out, as
   * `<library>/<file>` in the package's `extra` folder, with where each text comes from. The wheels list nothing of
   * this, so it was worked out from Pyodide's build recipes
   * (https://github.com/pyodide/pyodide-recipes/tree/850fd3862f498c4c82f63544a3aaaf953b72b593/packages), the library
   * versions in Emscripten 5.0.3's ports and the version strings in the wheels. A new version needs that done again.
   */
  extra?: readonly { file: string; source: string }[]
  /** A credit the licences ask to be shown, which ends the notice's note. */
  credit?: string
}

/** Parts that more than one package holds. */
const FREETYPE = {
  file: 'freetype/FTL.TXT',
  source: 'https://github.com/freetype/freetype/blob/VER-2-13-3/docs/FTL.TXT',
}
const PYBIND11 = { file: 'pybind11/LICENSE', source: 'https://github.com/pybind/pybind11/blob/v3.1.0/LICENSE' }
const FREETYPE_CREDIT =
  'Portions of this software are copyright © 2024 The FreeType Project (www.freetype.org). All rights reserved.'

/** The licences of what matplotlib's source bundles, which its wheel's own LICENSE leaves out. */
const MATPLOTLIB_BUNDLED = [
  'AMSFONTS',
  'BAKOMA',
  'CARLOGO',
  'COLORBREWER',
  'COURIERTEN',
  'JSXTOOLS_RESIZE_OBSERVER',
  'QT4_EDITOR',
  'SOLARIZED',
  'YORICK',
].map((name) => ({
  file: `matplotlib/LICENSE_${name}`,
  source: 'https://github.com/matplotlib/matplotlib/tree/v3.10.8/LICENSE',
}))

export const PYTHON_LICENCES: Readonly<Record<string, PythonLicence>> = {
  Pillow: {
    version: '12.2.0',
    licence: 'MIT-CMU',
    files: ['LICENSE'],
    extra: [
      FREETYPE,
      { file: 'libjpeg/README', source: 'https://github.com/libjpeg-turbo/ijg/blob/jpeg-9f/README' },
      { file: 'zlib/LICENSE', source: 'https://github.com/madler/zlib/blob/v1.3.1/LICENSE' },
      { file: 'libtiff/COPYRIGHT', source: 'https://gitlab.com/libtiff/libtiff/-/blob/v4.4.0/COPYRIGHT' },
      { file: 'libwebp/COPYING', source: 'https://github.com/webmproject/libwebp/tree/v1.2.2' },
      { file: 'libwebp/PATENTS', source: 'https://github.com/webmproject/libwebp/tree/v1.2.2' },
    ],
    credit: `${FREETYPE_CREDIT} This software is based in part on the work of the Independent JPEG Group.`,
  },
  contourpy: { version: '1.3.3', licence: 'BSD-3-Clause', files: ['LICENSE'], extra: [PYBIND11] },
  cycler: { version: '0.12.1', licence: 'BSD-3-Clause', files: ['LICENSE'] },
  fonttools: {
    version: '4.62.1',
    licence: 'MIT AND OFL-1.1 AND BSD-3-Clause AND Apache-2.0',
    files: ['LICENSE', 'LICENSE.external'],
  },
  kiwisolver: {
    version: '1.5.0',
    licence: 'BSD-3-Clause',
    files: ['LICENSE'],
    extra: [{ file: 'cppy/LICENSE', source: 'https://github.com/nucleic/cppy/blob/1.3.1/LICENSE' }],
  },
  matplotlib: {
    version: '3.10.8',
    licence: 'Matplotlib licence (PSF-based)',
    files: ['LICENSE'],
    extra: [
      { file: 'dejavu/LICENSE_DEJAVU', source: 'the wheel, under matplotlib/mpl-data/fonts/ttf/' },
      { file: 'stix/LICENSE_STIX', source: 'the wheel, under matplotlib/mpl-data/fonts/ttf/' },
      { file: 'pdfcorefonts/readme.txt', source: 'the wheel, under matplotlib/mpl-data/fonts/pdfcorefonts/' },
      ...MATPLOTLIB_BUNDLED,
      /** Anti-Grain Geometry. Only the comment that opens the file, which is its licence. */
      {
        file: 'agg/agg_basics.h',
        source: 'https://github.com/matplotlib/matplotlib/blob/v3.10.8/extern/agg24-svn/include/agg_basics.h',
      },
      { file: 'qhull/COPYING.txt', source: 'https://github.com/qhull/qhull/blob/v8.0.2/COPYING.txt' },
      /** Humor Sans, which Pyodide adds to the wheel. Debian's copyright file holds its licence, the SIL OFL 1.1. */
      {
        file: 'humor-sans/copyright',
        source: 'https://metadata.ftp-master.debian.org/changelogs/main/f/fonts-humor-sans/unstable_copyright',
      },
      FREETYPE,
      PYBIND11,
    ],
    credit: FREETYPE_CREDIT,
  },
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
  packaging: {
    version: '26.1',
    licence: 'Apache-2.0 OR BSD-2-Clause',
    files: ['LICENSE', 'LICENSE.APACHE', 'LICENSE.BSD'],
  },
  pandas: { version: '3.0.2', licence: 'BSD-3-Clause', files: ['LICENSE'] },
  pyparsing: { version: '3.3.2', licence: 'MIT', files: ['LICENSE'] },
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
    const folder = join(dir, `${name}-${version}`)
    const note = `A Python package, served as the wheel Pyodide ${ENGINES.python.version} built. Source: https://pypi.org/project/${name}/${version}/`
    return {
      name,
      version,
      licence: known.licence,
      texts: [
        ...known.files.map((file) => ({
          file: `${file} (from the wheel)`,
          text: readFileSync(join(folder, file), 'utf8'),
        })),
        ...(known.extra ?? []).map(({ file, source }) => ({
          file: `${file} (from ${source})`,
          text: readFileSync(join(folder, 'extra', file), 'utf8'),
        })),
      ],
      note: known.credit ? `${note} ${known.credit}` : note,
    }
  })
}
