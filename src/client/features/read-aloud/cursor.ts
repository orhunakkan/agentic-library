import type { CompiledReplacements } from '~/shared/read-aloud/replacements'
import { type Utterance, utterances } from '~/shared/read-aloud/sentences'
import type { SpeechChapter } from '~/shared/read-aloud/speech-text'

export type Plan = readonly (readonly Utterance[])[]

export interface Cursor {
  pageIndex: number
  utteranceIndex: number
}

export const CHARS_PER_SECOND = 15

export function planChapter(
  chapter: Pick<SpeechChapter, 'pages'>,
  lang: string,
  replacements: CompiledReplacements | null = null,
): Plan {
  return chapter.pages.map((page) => utterances(page, lang, { replacements }))
}

export function utteranceAt(plan: Plan, cursor: Cursor): Utterance | null {
  return plan[cursor.pageIndex]?.[cursor.utteranceIndex] ?? null
}

function fromPage(plan: Plan, pageIndex: number): Cursor | null {
  for (let i = Math.max(0, pageIndex); i < plan.length; i++)
    if (plan[i]?.length) return { pageIndex: i, utteranceIndex: 0 }
  return null
}

export const first = (plan: Plan): Cursor | null => fromPage(plan, 0)

export function next(plan: Plan, cursor: Cursor): Cursor | null {
  if (cursor.utteranceIndex + 1 < (plan[cursor.pageIndex]?.length ?? 0))
    return { pageIndex: cursor.pageIndex, utteranceIndex: cursor.utteranceIndex + 1 }
  return fromPage(plan, cursor.pageIndex + 1)
}

export function prev(plan: Plan, cursor: Cursor): Cursor | null {
  if (cursor.utteranceIndex > 0) return { pageIndex: cursor.pageIndex, utteranceIndex: cursor.utteranceIndex - 1 }
  for (let i = cursor.pageIndex - 1; i >= 0; i--) {
    const length = plan[i]?.length ?? 0
    if (length) return { pageIndex: i, utteranceIndex: length - 1 }
  }
  return null
}

export function atOffset(plan: Plan, pageIndex: number, offset: number): Cursor | null {
  const page = plan[pageIndex]
  if (!page) return null
  const index = page.findIndex((utterance) => utterance.end > offset)
  return index >= 0 ? { pageIndex, utteranceIndex: index } : fromPage(plan, pageIndex + 1)
}

const charLength = (utterance: Utterance) => utterance.say.length

function totalChars(plan: Plan): number {
  return plan.reduce((total, page) => total + page.reduce((sum, utterance) => sum + charLength(utterance), 0), 0)
}

function charsBefore(plan: Plan, cursor: Cursor): number {
  let count = 0
  for (let i = 0; i < cursor.pageIndex; i++) {
    for (const utterance of plan[i] ?? []) count += charLength(utterance)
  }
  for (const utterance of (plan[cursor.pageIndex] ?? []).slice(0, cursor.utteranceIndex)) {
    count += charLength(utterance)
  }
  return count
}

export function fraction(plan: Plan, cursor: Cursor): number {
  const total = totalChars(plan)
  return total > 0 ? charsBefore(plan, cursor) / total : 0
}

export function atFraction(plan: Plan, ratio: number): Cursor | null {
  const target = Math.min(Math.max(ratio, 0), 1) * totalChars(plan)
  let charsSoFar = 0
  let last: Cursor | null = null
  for (const [pageIndex, page] of plan.entries()) {
    for (const [utteranceIndex, utterance] of page.entries()) {
      last = { pageIndex, utteranceIndex }
      if (charsSoFar + charLength(utterance) > target) return last
      charsSoFar += charLength(utterance)
    }
  }
  return last
}

export function minutesLeft(plan: Plan, cursor: Cursor, rate: number): number {
  const chars = totalChars(plan) - charsBefore(plan, cursor)
  return Math.ceil(chars / (CHARS_PER_SECOND * rate) / 60)
}

export function onLastPage(plan: Plan, cursor: Cursor): boolean {
  return fromPage(plan, cursor.pageIndex + 1) === null
}
