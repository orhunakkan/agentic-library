import { describe, expect, it } from 'vitest'
import { qrPath } from '~/server/totp/qr'

/** The modules a path paints, as rows of `#` and `.`, read back from its `M x y h n` runs. */
function painted({ size, path }: { size: number; path: string }): string[] {
  const rows = Array.from({ length: size }, () => Array<string>(size).fill('.'))
  for (const [, x, y, run] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g))
    for (let i = 0; i < Number(run); i++) (rows[Number(y)] as string[])[Number(x) + i] = '#'
  return rows.map((row) => row.join(''))
}

describe('qrPath', () => {
  const rows = painted(qrPath('otpauth://totp/Folio:ada?secret=GEZDGNBV'))

  it('leaves the four clear modules a scanner needs on every side', () => {
    const clear = '.'.repeat(rows.length)
    expect([...rows.slice(0, 4), ...rows.slice(-4)]).toEqual(Array(8).fill(clear))
    for (const row of rows) expect([row.slice(0, 4), row.slice(-4)]).toEqual(['....', '....'])
  })

  it('draws the three corner squares', () => {
    const finder = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######']
    const corner = (top: number, left: number) => rows.slice(top, top + 7).map((row) => row.slice(left, left + 7))
    expect(corner(4, 4)).toEqual(finder)
    expect(corner(4, rows.length - 11)).toEqual(finder)
    expect(corner(rows.length - 11, 4)).toEqual(finder)
  })
})
