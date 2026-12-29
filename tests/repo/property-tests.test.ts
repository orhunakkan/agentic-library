import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../..')
const TESTS_DIR = path.join(ROOT, 'tests')
const ALLOWED_CALLER = 'tests/support/shared/arbitraries.ts'
const DIRECT_FC_ASSERT = /\bfc\.assert\s*\(/

function walkTestFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkTestFiles(full))
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(full)
    }
  }
  return files
}

describe('property-based test conventions', () => {
  it('routes every fast-check assertion through assertProperty instead of calling fc.assert directly', () => {
    const offenders: string[] = []
    for (const file of walkTestFiles(TESTS_DIR)) {
      const relative = path.relative(ROOT, file).replaceAll('\\', '/')
      if (relative === ALLOWED_CALLER) continue
      const source = readFileSync(file, 'utf8')
      if (DIRECT_FC_ASSERT.test(source)) offenders.push(relative)
    }
    expect(offenders).toEqual([])
  })
})
