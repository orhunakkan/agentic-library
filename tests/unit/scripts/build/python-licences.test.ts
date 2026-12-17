import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { closureEntries, type LockPackage, PYTHON_PACKAGES } from '~/shared/run-code/python-packages'
import { PYTHON_LICENCES, pythonNotices } from '../../../../scripts/build/python-licences.ts'
import { installedLock } from '../../../../scripts/run-code/fetch-packages.ts'

const entry = (name: string, version: string): LockPackage => ({
  name,
  version,
  file_name: `${name}-${version}-py3-none-any.whl`,
  sha256: 'a'.repeat(64),
  depends: [],
  imports: [name],
})

describe('pythonNotices', () => {
  const dir = mkdtempSync(join(tmpdir(), 'python-licences-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('lists each served Python package with its licence and every licence file from its wheel', () => {
    const notices = pythonNotices(closureEntries(installedLock(), PYTHON_PACKAGES))
    expect(notices.map((n) => [n.name, n.version, n.licence])).toEqual([
      ['contourpy', '1.3.3', 'BSD-3-Clause'],
      ['cycler', '0.12.1', 'BSD-3-Clause'],
      ['fonttools', '4.62.1', 'MIT AND OFL-1.1 AND BSD-3-Clause AND Apache-2.0'],
      ['kiwisolver', '1.5.0', 'BSD-3-Clause'],
      ['matplotlib', '3.10.8', 'Matplotlib licence (PSF-based)'],
      ['mpmath', '1.4.1', 'BSD-3-Clause'],
      ['numpy', '2.4.6', 'BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0'],
      ['packaging', '26.1', 'Apache-2.0 OR BSD-2-Clause'],
      ['pandas', '3.0.2', 'BSD-3-Clause'],
      ['Pillow', '12.2.0', 'MIT-CMU'],
      ['pyparsing', '3.3.2', 'MIT'],
      ['python-dateutil', '2.9.0.post0', 'Apache-2.0 AND BSD-3-Clause'],
      ['pytz', '2026.1.post1', 'MIT'],
      ['six', '1.17.0', 'MIT'],
      ['sympy', '1.14.0', 'BSD-3-Clause'],
    ])
    for (const notice of notices) {
      expect(notice.note).toContain(
        `A Python package, served as the wheel Pyodide 314.0.8 built. Source: https://pypi.org/project/${notice.name}/${notice.version}/`,
      )
      expect(notice.texts.length).toBeGreaterThan(0)
      for (const { file, text } of notice.texts) expect([file, text.length > 100]).toEqual([file, true])
    }
    const numpy = notices.find((notice) => notice.name === 'numpy')
    expect(numpy?.texts.map((text) => text.file)).toContain('numpy/_core/src/highway/LICENSE (from the wheel)')
  })

  it('adds the licences of the fonts and compiled-in code a wheel holds without naming, each with its source', () => {
    const notices = pythonNotices(closureEntries(installedLock(), PYTHON_PACKAGES))
    const extras = (name: string) =>
      notices
        .find((notice) => notice.name === name)
        ?.texts.map((text) => text.file)
        .filter((file) => !file.endsWith('(from the wheel)'))
    const matplotlibLicences = 'https://github.com/matplotlib/matplotlib/tree/v3.10.8/LICENSE'
    const freetype = 'freetype/FTL.TXT (from https://github.com/freetype/freetype/blob/VER-2-13-3/docs/FTL.TXT)'
    const pybind11 = 'pybind11/LICENSE (from https://github.com/pybind/pybind11/blob/v3.1.0/LICENSE)'
    expect(extras('matplotlib')).toEqual([
      'dejavu/LICENSE_DEJAVU (from the wheel, under matplotlib/mpl-data/fonts/ttf/)',
      'stix/LICENSE_STIX (from the wheel, under matplotlib/mpl-data/fonts/ttf/)',
      'pdfcorefonts/readme.txt (from the wheel, under matplotlib/mpl-data/fonts/pdfcorefonts/)',
      ...[
        'AMSFONTS',
        'BAKOMA',
        'CARLOGO',
        'COLORBREWER',
        'COURIERTEN',
        'JSXTOOLS_RESIZE_OBSERVER',
        'QT4_EDITOR',
        'SOLARIZED',
        'YORICK',
      ].map((name) => `matplotlib/LICENSE_${name} (from ${matplotlibLicences})`),
      'agg/agg_basics.h (from https://github.com/matplotlib/matplotlib/blob/v3.10.8/extern/agg24-svn/include/agg_basics.h)',
      'qhull/COPYING.txt (from https://github.com/qhull/qhull/blob/v8.0.2/COPYING.txt)',
      'humor-sans/copyright (from https://metadata.ftp-master.debian.org/changelogs/main/f/fonts-humor-sans/unstable_copyright)',
      freetype,
      pybind11,
    ])
    expect(extras('contourpy')).toEqual([pybind11])
    expect(extras('kiwisolver')).toEqual(['cppy/LICENSE (from https://github.com/nucleic/cppy/blob/1.3.1/LICENSE)'])
    expect(extras('Pillow')).toEqual([
      freetype,
      'libjpeg/README (from https://github.com/libjpeg-turbo/ijg/blob/jpeg-9f/README)',
      'zlib/LICENSE (from https://github.com/madler/zlib/blob/v1.3.1/LICENSE)',
      'libtiff/COPYRIGHT (from https://gitlab.com/libtiff/libtiff/-/blob/v4.4.0/COPYRIGHT)',
      'libwebp/COPYING (from https://github.com/webmproject/libwebp/tree/v1.2.2)',
      'libwebp/PATENTS (from https://github.com/webmproject/libwebp/tree/v1.2.2)',
    ])
    for (const name of ['cycler', 'fonttools', 'numpy', 'packaging', 'pandas', 'pyparsing'])
      expect([name, extras(name)]).toEqual([name, []])
  })

  it('ends the note with the credit a licence asks for', () => {
    const notices = pythonNotices(closureEntries(installedLock(), PYTHON_PACKAGES))
    const credits = notices.map((notice) => [notice.name, notice.note?.split(`/${notice.version}/`)[1]])
    const freetype =
      ' Portions of this software are copyright © 2024 The FreeType Project (www.freetype.org). All rights reserved.'
    expect(credits.filter(([, credit]) => credit)).toEqual([
      ['matplotlib', freetype],
      ['Pillow', `${freetype} This software is based in part on the work of the Independent JPEG Group.`],
    ])
  })

  it('fails, naming the package, when one is served with no entry at the lock’s version', () => {
    expect(() => pythonNotices([entry('numpy', '9.9.9')])).toThrow(
      'numpy 9.9.9 is served to browsers but has no entry at that version in scripts/build/python-licences.ts',
    )
    expect(() => pythonNotices([entry('scipy', '1.0.0')])).toThrow(
      'scipy 1.0.0 is served to browsers but has no entry at that version',
    )
  })

  it('reads the texts from each package’s own folder', () => {
    mkdirSync(join(dir, 'six-1.0'))
    writeFileSync(join(dir, 'six-1.0/LICENSE'), 'six licence')
    const licences = { six: { version: '1.0', licence: 'MIT', files: ['LICENSE'] } }
    expect(pythonNotices([entry('six', '1.0')], licences, dir)[0]?.texts).toEqual([
      { file: 'LICENSE (from the wheel)', text: 'six licence' },
    ])
  })

  it('has an entry for every package served, and none for a package that isn’t', () => {
    const served = closureEntries(installedLock(), PYTHON_PACKAGES).map((e) => e.name)
    expect(Object.keys(PYTHON_LICENCES).sort()).toEqual(served.sort())
  })
})
