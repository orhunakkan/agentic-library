import type { PagePosition } from '../content/position.ts'
import { parsePosition } from '../content/position.ts'
import type { AiProvider } from '../lib/ai-models.ts'
import { codePointCount } from '../lib/code-point-count.ts'
import { endpoint } from '../lib/endpoint.ts'
import { isObject, isOneOf, only } from '../lib/json-shape.ts'
import { NAME_MAX } from './limits.ts'

/** What an X-Ray entry is: a person, a place, or a term the book uses. */
export type XrayKind = 'person' | 'place' | 'term'

export const XRAY_KINDS = ['person', 'place', 'term'] as const satisfies readonly XrayKind[]

/** What one chapter says about one entry, as the model answers it. */
export interface XrayChapterEntry {
  name: string
  kind: XrayKind
  aliases: string[]
  /** About this chapter only, at most NOTE_MAX characters. */
  note: string
}

/** One chapter's note on an entry. `chapter` is the chapter's index, from 0. */
export interface XrayNote {
  chapter: number
  chapterTitle: string
  note: string
}

/** An entry as the X-Ray tab shows it: every chapter's note on it, merged, in reading order. */
export interface XrayEntry {
  name: string
  kind: XrayKind
  aliases: string[]
  /** The index of the first chapter that notes it. */
  firstChapter: number
  notes: XrayNote[]
}

/** What the X-Ray endpoint is asked: the index so far, to build what is missing, an entry's mentions, or to delete. */
export type XrayAction = 'view' | 'build' | 'mentions' | 'delete'

/** The body the X-Ray tab posts: always the reader's page, since what X-Ray shows stops there. */
export type XrayBody =
  | { position: PagePosition; action: 'view' | 'delete' }
  | { position: PagePosition; action: 'build'; scope?: 'current' }
  | { position: PagePosition; action: 'mentions'; name: string }

/** What building the missing chapters would send: how many, about how many tokens, and to which model. */
export interface XrayEstimate {
  chapters: number
  tokens: number
  provider: AiProvider
  /** The model's id, or the endpoint's model name. */
  model: string
  modelName: string
}

/** Why a build stopped before every missing chapter was built. */
export type XrayBuildError =
  | 'rate'
  | 'key_rejected'
  | 'billing'
  | 'busy'
  | 'too_long'
  | 'bad_format'
  | 'unreachable'
  | 'failed'

/**
 * The index as the reader may see it at their page, and what building more would take. `built` and `missing` are
 * chapter indexes, from 0: the chapters built from the book's current text, and the finished chapters that aren't.
 */
export interface XrayState {
  entries: XrayEntry[]
  built: number[]
  missing: number[]
  /** The reader's chapter, from 0. */
  chapter: number
  estimate: XrayEstimate
  /** The reader's chapter up to their page, which they may add before finishing it. */
  current: {
    /** About how many tokens adding it sends. */
    tokens: number
    /** The label of the page it is added up to, when it is added and shown; null when it isn't. */
    builtTo: string | null
    /** Whether it is added up to the reader's page, so there is nothing more to add. */
    upToDate: boolean
    /**
     * Whether the whole chapter is built, from before the reader went back into it. It shows once they finish the
     * chapter again, and adding it up to the page would replace it, so it can't be added.
     */
    builtWhole: boolean
  }
  /** False when the reader has no key, or no endpoint, for their model's provider. */
  canBuild: boolean
  /** Why the last build stopped early, with when to try again after the hourly limit; null when it didn't. */
  stopped: { error: XrayBuildError; retryAt: string | null } | null
}

/** A page an entry is named on, up to the reader's page. */
export interface XrayMention {
  href: string
  label: string
  snippet: { text: string; hit: boolean }[]
}

export interface XrayMentionsAnswer {
  mentions: XrayMention[]
}

export type XrayErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'no_key' | XrayBuildError

export type XrayRefusal = { error: Exclude<XrayErrorCode, 'rate'> } | { error: 'rate'; retryAt: string }

const ACTIONS = ['view', 'build', 'mentions', 'delete'] as const satisfies readonly XrayAction[]

/**
 * The X-Ray body, checked: a page position, a known action, for a build of the current chapter `scope: 'current'`, and
 * for mentions a name of at most NAME_MAX.
 */
export function parseXrayBody(value: unknown): XrayBody | null {
  if (!isObject(value) || !only(value, ['position', 'action', 'name', 'scope'])) return null
  const position = parsePosition(value.position)
  if (!position || !isOneOf(value.action, ACTIONS)) return null
  if (value.scope !== undefined && (value.action !== 'build' || value.scope !== 'current')) return null
  if (value.action !== 'mentions' && value.name !== undefined) return null
  if (value.action === 'build')
    return value.scope === 'current' ? { position, action: 'build', scope: 'current' } : { position, action: 'build' }
  if (value.action !== 'mentions') return { position, action: value.action }
  if (typeof value.name !== 'string') return null
  const name = value.name.replace(/\s+/g, ' ').trim()
  return name && codePointCount(name) <= NAME_MAX ? { position, action: 'mentions', name } : null
}

/** A book's X-Ray endpoint, under the reader's account. */
export const xrayEndpoint = (book: string) =>
  endpoint<XrayBody, XrayState | XrayMentionsAnswer, XrayRefusal>()({
    path: `/account/xray/${encodeURIComponent(book)}`,
    parse: parseXrayBody,
  })
