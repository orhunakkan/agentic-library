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
      ['mpmath', '1.4.1', 'BSD-3-Clause'],
      ['numpy', '2.4.6', 'BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0'],
      ['pandas', '3.0.2', 'BSD-3-Clause'],
      ['python-dateutil', '2.9.0.post0', 'Apache-2.0 AND BSD-3-Clause'],
      ['pytz', '2026.1.post1', 'MIT'],
      ['six', '1.17.0', 'MIT'],
      ['sympy', '1.14.0', 'BSD-3-Clause'],
    ])
    for (const notice of notices) {
      expect(notice.note).toBe(
        `A Python package, served as the wheel Pyodide 314.0.8 built. Source: https://pypi.org/project/${notice.name}/${notice.version}/`,
      )
      expect(notice.texts.length).toBeGreaterThan(0)
      for (const { file, text } of notice.texts) expect([file, text.length > 100]).toEqual([file, true])
    }
    expect(notices[1]?.texts.map((t) => t.file)).toContain('numpy/_core/src/highway/LICENSE (from the wheel)')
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
    expect(Object.keys(PYTHON_LICENCES).sort()).toEqual(served)
  })
})
