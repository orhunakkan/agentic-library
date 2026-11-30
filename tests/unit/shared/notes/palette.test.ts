import { describe, expect, it } from 'vitest'
import {
  HIGHLIGHTER_COLORS,
  inkShade,
  PAGE_COLORS,
  PEN_COLORS,
  pageShades,
  resolvePageColor,
} from '~/shared/notes/palette'

/** The WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
  const [red, green, blue] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ]
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrast(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [number, number]
  return (lighter + 0.05) / (darker + 0.05)
}

describe('the notes palette', () => {
  it('gives every pen and highlighter colour a shade for each page colour', () => {
    for (const page of PAGE_COLORS) {
      for (const color of PEN_COLORS) expect(inkShade({ tool: 'pen', color }, page)).toMatch(/^#[0-9a-f]{6}$/)
      for (const color of HIGHLIGHTER_COLORS)
        expect(inkShade({ tool: 'highlighter', color }, page)).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('draws ink dark on a light page and light on a dark page', () => {
    expect(luminance(inkShade({ tool: 'pen', color: 'ink' }, 'light'))).toBeLessThan(0.05)
    expect(luminance(inkShade({ tool: 'pen', color: 'ink' }, 'dark'))).toBeGreaterThan(0.8)
  })

  it('keeps every pen colour readable on its page', () => {
    for (const page of PAGE_COLORS) {
      const paper = pageShades(page).paper
      for (const color of PEN_COLORS)
        expect(contrast(inkShade({ tool: 'pen', color }, page), paper)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('draws the grid fainter than any pen colour', () => {
    for (const page of PAGE_COLORS) {
      const { paper, grid } = pageShades(page)
      const gridContrast = contrast(grid, paper)
      expect(gridContrast).toBeGreaterThan(1.1)
      for (const color of PEN_COLORS)
        expect(contrast(inkShade({ tool: 'pen', color }, page), paper)).toBeGreaterThan(gridContrast)
    }
  })

  it('reads Auto as the site theme, and Light or Dark as themselves', () => {
    expect(resolvePageColor('auto', true)).toBe('dark')
    expect(resolvePageColor('auto', false)).toBe('light')
    expect(resolvePageColor('light', true)).toBe('light')
    expect(resolvePageColor('dark', false)).toBe('dark')
  })
})
