import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appIconSvg, faviconSvg, ICON_GRID, ICON_LIME } from '~/shared/pwa/app-icon'
import { THEME_COLOR } from '~/shared/pwa/manifest'

/** Every corner of the F's rectangles, and each point its paths move or draw a line to, in grid units. */
const logoPoints = (svg: string) => {
  const points: [number, number][] = []
  for (const rect of svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
    const [x, y, w, h] = rect.slice(1).map(Number) as [number, number, number, number]
    points.push([x, y], [x + w, y], [x, y + h], [x + w, y + h])
  }
  for (const path of svg.matchAll(/<path d="([^"]+)"/g)) {
    for (const pair of (path[1] ?? '').matchAll(/([HV])([\d.]+)|(-?[\d.]+)[ ,](-?[\d.]+)/g)) {
      if (pair[3] !== undefined) points.push([Number(pair[3]), Number(pair[4])])
    }
  }
  return points
}

describe('appIconSvg', () => {
  for (const size of [180, 192, 512]) {
    it(`draws a ${size}px lime square, full bleed so platforms can mask it`, () => {
      const svg = appIconSvg(size)
      expect(svg).toContain(`width="${size}" height="${size}" viewBox="0 0 ${ICON_GRID} ${ICON_GRID}"`)
      expect(svg).toContain(`<rect width="${ICON_GRID}" height="${ICON_GRID}" fill="${ICON_LIME}"/>`)
    })
  }

  it('keeps the F inside the maskable safe zone, a circle of 40% of the width', () => {
    const center = ICON_GRID / 2
    const points = logoPoints(appIconSvg(512))
    expect(points.length).toBeGreaterThan(8)
    for (const [x, y] of points) expect(Math.hypot(x - center, y - center)).toBeLessThanOrEqual(0.4 * ICON_GRID)
  })

  it('draws a navy F with a folded corner, in the design’s navy and lime only, and no text', () => {
    const svg = appIconSvg(512)
    expect(svg.match(/fill="[^"]+"/g)).toEqual([
      `fill="${ICON_LIME}"`,
      `fill="${THEME_COLOR}"`,
      `fill="${THEME_COLOR}"`,
      `fill="${ICON_LIME}"`,
      `fill="${THEME_COLOR}"`,
    ])
    expect(svg).toContain(`fill="${ICON_LIME}" fill-opacity="0.4"`)
    expect(ICON_LIME).toBe('#B8F35C')
    expect(svg).not.toContain('<text')
  })
})

describe('faviconSvg', () => {
  it('draws the same F on a rounded lime tile, titled Folio', () => {
    const svg = faviconSvg()
    expect(svg).toContain(`viewBox="0 0 ${ICON_GRID} ${ICON_GRID}"`)
    expect(svg).toContain('<title>Folio</title>')
    expect(svg).toContain(`<rect width="${ICON_GRID}" height="${ICON_GRID}" rx="14" fill="${ICON_LIME}"/>`)
    expect(logoPoints(svg)).toEqual(logoPoints(appIconSvg(512)))
  })

  it('is what public/favicon.svg holds, so the tab icon matches the app icon', () => {
    const file = readFileSync(new URL('../../../../public/favicon.svg', import.meta.url), 'utf8')
    expect(file).toBe(`${faviconSvg()}\n`)
  })
})
