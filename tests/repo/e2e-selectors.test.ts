import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../..')
const E2E_DIR = path.join(ROOT, 'tests', 'e2e')

/** Disallowed CSS/tag/DOM-query selectors in E2E journey files unless explicitly annotated with `e2e-selector-ok:`. */
const FORBIDDEN_SELECTOR = /\.locator\(\s*['"`](?:[#.[]|a\[|summary['"`]|code['"`]|meta\[)|\bquerySelectorAll\s*\(/
const ALLOW_ANNOTATION = /(?:\/\*\*|\/\/)\s*e2e-selector-ok:\s*\S+/

describe('E2E user-facing selector lint', () => {
  it('avoids raw CSS/tag locators and querySelectorAll in tests/e2e/*.e2e.test.ts unless annotated', () => {
    const files = readdirSync(E2E_DIR)
      .filter((name) => name.endsWith('.e2e.test.ts'))
      .sort()
    expect(files.length).toBeGreaterThan(0)

    const violations: string[] = []
    for (const fileName of files) {
      const fullPath = path.join(E2E_DIR, fileName)
      const lines = readFileSync(fullPath, 'utf8').split('\n')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? ''
        if (!FORBIDDEN_SELECTOR.test(line)) continue
        const prevLine = lines[i - 1] ?? ''
        if (ALLOW_ANNOTATION.test(line) || ALLOW_ANNOTATION.test(prevLine)) continue
        violations.push(`tests/e2e/${fileName}:${i + 1}: ${line.trim()}`)
      }
    }

    expect(violations).toEqual([])
  })
})
