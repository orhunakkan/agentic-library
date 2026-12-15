import type { NotePage } from './format.ts'
import { PAGE_HEIGHT, PAGE_WIDTH } from './page.ts'

/** The templates a note page can be ruled with, in the order the page's menu lists them. */
export const PAGE_TEMPLATES = ['grid', 'lined', 'dotted', 'cornell', 'blank'] as const
export type PageTemplate = (typeof PAGE_TEMPLATES)[number]

/** A new page's template, and that of every page stored before templates, which names none. */
export const DEFAULT_TEMPLATE: PageTemplate = 'grid'

/** A line straight across or straight down the page. `heavy` lines are dividers, drawn twice as wide. */
export interface RulingLine {
  x1: number
  y1: number
  x2: number
  y2: number
  heavy: boolean
}

/** What a template draws under the ink, in page units. */
export interface Ruling {
  readonly lines: readonly RulingLine[]
  readonly dots: readonly { x: number; y: number }[]
}

/** The distance between grid lines, and between dots, in page units: 5 mm. */
export const GRID_SPACING = 50

/** How wide a dot is, in page units. */
export const DOT_SIZE = 6

/** The distance between writing rules in page units, 8 mm. */
const RULE_SPACING = 80

/** A lined page's first rule, and where its bottom margin starts: the last rule lies above it. */
const LINED_TOP = 250
const LINED_BOTTOM = 2900

/** A Cornell page's dividers: under the header, over the summary, and right of the cue column between those two. */
const CORNELL_HEADER = 300
const CORNELL_SUMMARY = 2400
const CORNELL_CUE = 630

/** The numbers from `from` up to, but not at, `before`, `by` apart. */
function steps(from: number, before: number, by: number): number[] {
  const values: number[] = []
  for (let value = from; value < before; value += by) values.push(value)
  return values
}

const across = (y: number, heavy = false): RulingLine => ({ x1: 0, y1: y, x2: PAGE_WIDTH, y2: y, heavy })

const COLUMNS = steps(GRID_SPACING, PAGE_WIDTH, GRID_SPACING)
const ROWS = steps(GRID_SPACING, PAGE_HEIGHT, GRID_SPACING)

/** Each template's ruling, made once, as a page is drawn again on every stroke and every move of its camera. */
const RULINGS: Record<PageTemplate, Ruling> = {
  grid: {
    lines: [
      ...COLUMNS.map((x) => ({ x1: x, y1: 0, x2: x, y2: PAGE_HEIGHT, heavy: false })),
      ...ROWS.map((y) => across(y)),
    ],
    dots: [],
  },
  lined: { lines: steps(LINED_TOP, LINED_BOTTOM, RULE_SPACING).map((y) => across(y)), dots: [] },
  dotted: { lines: [], dots: ROWS.flatMap((y) => COLUMNS.map((x) => ({ x, y }))) },
  cornell: {
    lines: [
      ...steps(CORNELL_HEADER + RULE_SPACING, CORNELL_SUMMARY, RULE_SPACING).map((y) => across(y)),
      across(CORNELL_HEADER, true),
      across(CORNELL_SUMMARY, true),
      { x1: CORNELL_CUE, y1: CORNELL_HEADER, x2: CORNELL_CUE, y2: CORNELL_SUMMARY, heavy: true },
    ],
    dots: [],
  },
  blank: { lines: [], dots: [] },
}

export const ruling = (template: PageTemplate): Ruling => RULINGS[template]

/** The template a page is ruled with. */
export const templateOf = (page: Pick<NotePage, 'template'>): PageTemplate => page.template ?? DEFAULT_TEMPLATE
