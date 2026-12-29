import path from 'node:path'
import * as fc from 'fast-check'
import { expect } from 'vitest'
import { type Block, escapeHtml } from '~/shared/import/render'
import type { Day } from '~/shared/reading-stats/days'

/** Default iteration budget for property-based tests so `pnpm check` stays fast and deterministic on failure. */
export const DEFAULT_NUM_RUNS = 150

const DAY_MS = 86_400_000
/** Days from Unix epoch for 1900-01-01 through 2100-12-31, spanning leap years, non-leap centuries and year boundaries. */
const MIN_EPOCH_DAY = -25_567
const MAX_EPOCH_DAY = 47_846

const EDGE_DAYS: readonly Day[] = [
  '1970-01-01',
  '1999-12-31',
  '2000-01-01',
  '2000-02-28',
  '2000-02-29',
  '2000-03-01',
  '2023-03-12',
  '2023-11-05',
  '2023-12-31',
  '2024-01-01',
  '2024-02-29',
  '2024-03-31',
  '2024-04-07',
  '2024-10-06',
  '2024-10-27',
  '2037-12-31',
  '2038-01-19',
]

/** Valid `YYYY-MM-DD` calendar dates across leap years, DST transitions and year boundaries. */
export const dayArb: fc.Arbitrary<Day> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .integer({ min: MIN_EPOCH_DAY, max: MAX_EPOCH_DAY })
      .map((dayIndex) => new Date(dayIndex * DAY_MS).toISOString().slice(0, 10)),
  },
  { weight: 1, arbitrary: fc.constantFrom(...EDGE_DAYS) },
)

/** Representative IANA timezones covering UTC, positive/negative half-hour offsets and northern/southern DST rules. */
export const REPRESENTATIVE_IANA_ZONES = [
  'UTC',
  'America/Chicago',
  'America/New_York',
  'America/St_Johns',
  'America/Santiago',
  'America/Havana',
  'America/Asuncion',
  'Europe/Berlin',
  'Asia/Kolkata',
  'Pacific/Auckland',
  'Pacific/Chatham',
  'Pacific/Kiritimati',
  'Australia/Lord_Howe',
] as const

/** IANA timezone names from `REPRESENTATIVE_IANA_ZONES`. */
export const ianaZoneArb: fc.Arbitrary<string> = fc.constantFrom(...REPRESENTATIVE_IANA_ZONES)

/** Lowercase `#rrggbb` hex colour strings. */
export const hexColorArb: fc.Arbitrary<string> = fc
  .integer({ min: 0, max: 0xffffff })
  .map((rgb) => `#${rgb.toString(16).padStart(6, '0')}`)

const ASCII_LETTERS = [...'abcdefghijklmnopqrstuvwxyz']

const tokenPrefixArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...ASCII_LETTERS),
  minLength: 2,
  maxLength: 6,
})

function buildWords(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, i) => `${prefix}${i}`).join(' ')
}

/** Realistic rendered `Block` values (paragraphs, blockquotes and headings) for `paginate`. */
export const blockArb: fc.Arbitrary<Block> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc
      .record({ prefix: tokenPrefixArb, words: fc.integer({ min: 1, max: 180 }) })
      .map(({ prefix, words }) => ({
        html: `<p>${escapeHtml(buildWords(prefix, words))}</p>`,
        words,
        heading: false,
      })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({ prefix: tokenPrefixArb, words: fc.integer({ min: 1, max: 120 }) })
      .map(({ prefix, words }) => ({
        html: `<blockquote><p>${escapeHtml(buildWords(prefix, words))}</p></blockquote>`,
        words,
        heading: false,
      })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({
        level: fc.constantFrom<3 | 4>(3, 4),
        prefix: tokenPrefixArb,
        words: fc.integer({ min: 1, max: 12 }),
      })
      .map(({ level, prefix, words }) => ({
        html: `<h${level}>${escapeHtml(buildWords(prefix, words))}</h${level}>`,
        words,
        heading: true,
      })),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({ prefix: tokenPrefixArb, words: fc.integer({ min: 450, max: 750 }) })
      .map(({ prefix, words }) => ({
        html: `<p>${escapeHtml(buildWords(prefix, words))}</p>`,
        words,
        heading: false,
      })),
  },
)

const UNICODE_UNITS: readonly string[] = [
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  ' ',
  '\t',
  '\n',
  '-',
  '—',
  '–',
  '"',
  "'",
  '“',
  '”',
  '‘',
  '’',
  ',',
  '.',
  '!',
  '?',
  ';',
  ':',
  '/',
  '\\',
  '%',
  '#',
  '=',
  '+',
  '@',
  '*',
  '_',
  '[',
  ']',
  '(',
  ')',
  '<',
  '>',
  '&',
  '日',
  '本',
  '語',
  '読',
  '書',
  '猫',
  '中',
  '文',
  '한',
  '글',
  'م',
  'ر',
  'ح',
  'ب',
  'ا',
  'ع',
  'ي',
  'ق',
  'ء',
  'ة',
  'e\u0301',
  'a\u0308',
  'n\u0303',
  'o\u0302',
  '\u0301',
  '\u0308',
  '📚',
  '🌍',
  '✨',
  '🔥',
  '🧪',
  '👩\u200d🔬',
]

/** Strings mixing ASCII, CJK, RTL Arabic, combining marks, surrogate-pair emoji and punctuation without lone surrogates. */
export const unicodeTextArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.string({ unit: fc.constantFrom(...UNICODE_UNITS), maxLength: 60 }) },
  { weight: 2, arbitrary: fc.string({ unit: 'grapheme', maxLength: 40 }) },
  { weight: 1, arbitrary: fc.string({ maxLength: 40 }) },
)

const FC_SEED_RE = /\bseed:\s*(-?\d+)/
const FC_PATH_RE = /\bpath:\s*"([^"]+)"/

function buildReplayLine(errorMessage: string): string | null {
  const seedMatch = FC_SEED_RE.exec(errorMessage)
  const pathMatch = FC_PATH_RE.exec(errorMessage)
  if (!seedMatch || !pathMatch) return null

  const rawTestPath = expect.getState().testPath
  const relativeTestFile = rawTestPath ? path.relative(process.cwd(), rawTestPath).replaceAll('\\', '/') : '<test-file>'
  const config = relativeTestFile.startsWith('tests/integration/')
    ? 'tests/vitest.integration.config.ts'
    : 'tests/vitest.config.ts'
  return `Replay: FC_SEED=${seedMatch[1]} FC_PATH="${pathMatch[1]}" pnpm exec vitest run --config ${config} --reporter=default ${relativeTestFile}`
}

/**
 * Runs a fast-check property with global `FC_SEED`/`FC_NUM_RUNS` settings (defaulting to `DEFAULT_NUM_RUNS` = 150)
 * and `FC_PATH` replay support, appending a copy-pasteable replay command on failure.
 */
export async function assertProperty<T>(property: fc.Property<T>, params?: fc.Parameters<T>): Promise<void> {
  const globalConfig = fc.readConfigureGlobal()
  const numRuns = params?.numRuns ?? globalConfig.numRuns ?? DEFAULT_NUM_RUNS
  const envPath = process.env.FC_PATH?.trim()
  const effectiveParams: fc.Parameters<T> = {
    ...params,
    numRuns,
    ...(params?.path === undefined && envPath ? { path: envPath } : {}),
  }

  try {
    await fc.assert(property, effectiveParams)
  } catch (error) {
    if (error instanceof Error) {
      const replayLine = buildReplayLine(error.message)
      if (replayLine) error.message = `${error.message}\n${replayLine}`
    }
    throw error
  }
}
