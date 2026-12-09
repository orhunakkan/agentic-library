import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appIconSvg, brandMarkSvg, faviconSvg, ICON_GRID, ICON_LIME } from '~/shared/pwa/app-icon'
import { THEME_COLOR } from '~/shared/pwa/manifest'
import { logoPoints } from '../../../support/shared/icon-points'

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

describe('brandMarkSvg', () => {
  it('draws the favicon’s tile and F in the box it is given, for cards and pages to place beside the wordmark', () => {
    const mark = brandMarkSvg({ x: 80, y: 539, size: 22 })
    expect(mark).toMatch(/^<svg x="80" y="539" width="22" height="22" viewBox="0 0 64 64">/)
    expect(mark).toContain(`<rect width="${ICON_GRID}" height="${ICON_GRID}" rx="14" fill="${ICON_LIME}"/>`)
    expect(logoPoints(mark)).toEqual(logoPoints(faviconSvg()))
    expect(mark).not.toContain('<circle')
  })
})

describe('public/offline.html', () => {
  it('shows the Folded F, not the old ring', () => {
    const page = readFileSync(new URL('../../../../public/offline.html', import.meta.url), 'utf8')
    expect(page).not.toContain('<circle')
    expect(logoPoints(page)).toEqual(logoPoints(faviconSvg()))
    expect(page).toContain(`rx="14" fill="${ICON_LIME}"`)
  })
})
