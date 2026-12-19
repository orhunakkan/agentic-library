import type { Block } from './render.ts'

export const PAGE_MIN = 450
export const PAGE_MAX = 650

function pageCost(words: number, endsWithHeading: boolean): number {
  let cost = 0
  if (words < PAGE_MIN) cost += (PAGE_MIN - words) ** 2
  else if (words > PAGE_MAX) cost += (words - PAGE_MAX) ** 2
  cost += 1000
  if (endsWithHeading) cost += 1e9
  return cost
}

function at<T>(items: readonly T[], i: number): T {
  const item = items[i]
  if (item === undefined) throw new Error(`paginate: index ${i} out of range`)
  return item
}

const NOTE_MARKER = /<button type="button" data-note( aria-label="[^"]*")>([^<]*)<\/button>/g

/**
 * Joins a page's blocks, numbers its note markers from 1 and lists their notes at its end. Only the renderer writes
 * these strings, since it escapes every `<` in a book's text. The numbers are not ids, as a scrolling reader shows
 * several pages at once.
 */
function joinPage(blocks: readonly Block[]): string {
  const marks: string[] = []
  const html = blocks
    .map((b) => b.html)
    .join('')
    .replace(NOTE_MARKER, (_, label: string, mark: string) => {
      marks.push(mark)
      return `<button type="button" data-note="${marks.length}"${label}>${mark}</button>`
    })
  const notes = blocks.flatMap((b) => b.notes ?? [])
  if (!notes.length) return html
  const items = notes.map(
    (note, i) => `<li data-note-body="${i + 1}" data-mark="${(marks[i] ?? '').replace(/"/g, '&quot;')}">${note}</li>`,
  )
  return `${html}<aside class="notes" role="doc-endnotes" aria-label="Notes"><ol>${items.join('')}</ol></aside>`
}

function bestBreakBefore(
  end: number,
  endsWithHeading: boolean,
  prefix: readonly number[],
  best: readonly number[],
): { cost: number; start: number } {
  const hardMax = PAGE_MAX * 3
  let bestCost = Infinity
  let start = -1
  for (let j = end - 1; j >= 0; j--) {
    const words = at(prefix, end) - at(prefix, j)
    if (words > hardMax && end - j > 1) break
    const before = at(best, j)
    if (before === Infinity) continue
    const cost = before + pageCost(words, endsWithHeading)
    if (cost < bestCost) {
      bestCost = cost
      start = j
    }
  }
  return { cost: bestCost, start }
}

export function paginate(blocks: Block[]): string[] {
  const blockCount = blocks.length
  if (blockCount === 0) return []
  const prefix = [0]
  let running = 0
  for (const block of blocks) {
    running += block.words
    prefix.push(running)
  }
  if (running <= PAGE_MAX) return [joinPage(blocks)]

  const best = new Array<number>(blockCount + 1).fill(Infinity)
  const from = new Array<number>(blockCount + 1).fill(-1)
  best[0] = 0
  for (let i = 1; i <= blockCount; i++) {
    const { cost, start } = bestBreakBefore(i, at(blocks, i - 1).heading, prefix, best)
    best[i] = cost
    from[i] = start
  }
  const pages: string[] = []
  let i = blockCount
  while (i > 0) {
    const j = at(from, i)
    pages.unshift(joinPage(blocks.slice(j, i)))
    i = j
  }
  return pages
}
