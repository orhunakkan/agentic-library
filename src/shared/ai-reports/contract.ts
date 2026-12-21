import { cleanText } from '../import/blocks.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { endpoint } from '../lib/endpoint.ts'
import { isObject, isOneOf, only } from '../lib/json-shape.ts'

/** Where in Folio the reported answer was shown. */
export const AI_REPORT_SURFACES = [
  'ask',
  'quiz',
  'cards',
  'guide',
  'repo',
  'xray',
  'summary',
  'note',
  'lookup',
] as const

export type AiReportSurface = (typeof AI_REPORT_SURFACES)[number]

export const AI_REPORT_REASONS = ['harmful', 'hateful', 'sexual', 'false', 'other'] as const

export type AiReportReason = (typeof AI_REPORT_REASONS)[number]

/** The most of an answer a report carries, in characters (code points); the browser cuts a longer one at a word. */
export const REPORT_ANSWER_MAX = 4_000

/** The longest comment on a report, in characters (code points). */
export const REPORT_COMMENT_MAX = 1_000

/** What the browser sends: never the book or the question, which the parser refuses. */
export interface AiReportBody {
  surface: AiReportSurface
  reason: AiReportReason
  answer: string
  comment?: string
}

export interface AiReport {
  surface: AiReportSurface
  reason: AiReportReason
  answer: string
  comment: string | null
}

export type AiReportErrorCode = 'signed_out' | 'invalid' | 'limited' | 'unavailable' | 'failed'

export type AiReportErrorAnswer =
  | { error: Exclude<AiReportErrorCode, 'limited'> }
  /** Past the reports a reader may send in an hour. */
  | { error: 'limited'; retryAt: string }

/** Text cleaned with its line breaks kept; null when it isn't text or is longer than `max` characters. */
function cleaned(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = cleanText(value, true).trim()
  return codePointCount(text) <= max ? text : null
}

function parseAiReport(value: unknown): AiReport | null {
  if (!isObject(value) || !only(value, ['surface', 'reason', 'answer', 'comment'])) return null
  const { surface, reason } = value
  const answer = cleaned(value.answer, REPORT_ANSWER_MAX)
  const comment = value.comment === undefined ? '' : cleaned(value.comment, REPORT_COMMENT_MAX)
  if (!isOneOf(surface, AI_REPORT_SURFACES) || !isOneOf(reason, AI_REPORT_REASONS)) return null
  if (!answer || comment === null) return null
  return { surface, reason, answer, comment: comment || null }
}

/** Reports an answer AI wrote to the people who run the site. */
export const AI_REPORT = endpoint<AiReportBody, { sent: true }, AiReportErrorAnswer>()({
  path: '/account/ai-reports',
  parse: parseAiReport,
})
