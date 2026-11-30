import { PICTURE_MAX_CHOSEN_WIDTH } from './contract.ts'

export interface SrcsetCandidate {
  url: string
  width: number | null
  density: number | null
}

export function parseSrcset(srcset: string): SrcsetCandidate[] {
  const out: SrcsetCandidate[] = []
  let at = 0
  while (at < srcset.length) {
    while (at < srcset.length && /[\s,]/.test(srcset[at] as string)) at++
    if (at >= srcset.length) break
    let end = at
    while (end < srcset.length && !/\s/.test(srcset[end] as string)) end++
    let url = srcset.slice(at, end)
    at = end
    let descriptors = ''
    if (url.endsWith(',')) url = url.replace(/,+$/, '')
    else {
      const comma = srcset.indexOf(',', at)
      descriptors = srcset.slice(at, comma === -1 ? srcset.length : comma)
      at = comma === -1 ? srcset.length : comma + 1
    }
    if (!url) continue
    let width: number | null = null
    let density: number | null = null
    for (const d of descriptors.trim().split(/\s+/).filter(Boolean)) {
      const m = /^(\d+(?:\.\d+)?)([wx])$/i.exec(d)
      if (!m) continue
      if ((m[2] as string).toLowerCase() === 'w') width = Math.round(Number(m[1]))
      else density = Number(m[1])
    }
    out.push({ url, width, density: width === null && density === null ? 1 : density })
  }
  return out
}

function largestWithin(
  candidates: readonly SrcsetCandidate[],
  size: (c: SrcsetCandidate) => number,
  max: number,
): string | null {
  const sorted = [...candidates].sort((a, b) => size(a) - size(b))
  const fitting = sorted.filter((c) => size(c) <= max)
  return (fitting.at(-1) ?? sorted[0])?.url ?? null
}

export function chooseCandidate(candidates: readonly SrcsetCandidate[]): string | null {
  const widths = candidates.filter((c) => c.width !== null)
  if (widths.length) return largestWithin(widths, (c) => c.width as number, PICTURE_MAX_CHOSEN_WIDTH)
  return largestWithin(candidates, (c) => c.density ?? 1, 2)
}
