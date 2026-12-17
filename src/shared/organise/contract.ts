import type { AskErrorCode } from '../ask/events.ts'
import type { AiProvider } from '../lib/ai-models.ts'

/** What one press of Start goes through: books (audiobooks among them), articles or highlights. */
export const ORGANISE_SCOPES = ['books', 'articles', 'highlights'] as const
export type OrganiseScope = (typeof ORGANISE_SCOPES)[number]

/** What an item is: a book or article gets shelves suggested, and a highlight tags. */
export type OrganiseKind = 'book' | 'highlight'

/** The most items one request asks about, and the most one press takes. */
export const BATCH_MAX: Record<OrganiseKind, number> = { book: 10, highlight: 25 }
export const PRESS_MAX: Record<OrganiseKind, number> = { book: 100, highlight: 250 }

/** The most requests one press makes, however few items fit in each. */
export const PRESS_REQUESTS = 20

/** The most items whose suggestions may wait for the reader at once. */
export const MAX_PROPOSED = 500

/** The most shelves or tags suggested for one item, and how many of them the reader may not have yet. */
export const NAMES_PER_ITEM = { all: 3, fresh: 1 }

/** The most names the reader doesn't have yet across all that is suggested. */
export const MAX_FRESH: Record<OrganiseKind, number> = { book: 10, highlight: 15 }

/** How long an item is kept: its suggestions, or that there was nothing to suggest. */
export const ORGANISE_KEPT_DAYS = 30

/** Why a run waits for the reader. */
export type OrganiseProblem = AskErrorCode | 'no_key' | 'model_changed' | 'limited'

/** What one press would take and send, at most. */
export interface PressPlan {
  items: number
  requests: number
  tokens: number
}

/** A scope's items that aren't sorted yet, and what a press takes of them; no plan while no model can answer. */
export interface OrganiseScopeView {
  scope: OrganiseScope
  count: number
  plan: PressPlan | null
}

/** How the reader's run stands. `interrupted` is one whose process died; a paused one says why, if there is a reason. */
export type OrganiseRunView =
  | { state: 'idle' }
  | {
      state: 'running' | 'interrupted' | 'paused'
      done: number
      total: number
      /** The items whose answer couldn't be read. */
      failed: number
      problem: OrganiseProblem | null
      retryAt: string | null
    }

/** A book or article by its title, or a highlight by its passage; `by` is the author or site, or the passage's book. */
export interface SuggestedItem {
  id: string
  text: string
  by: string | null
}

/** Everything suggested for one shelf, or with one tag. */
export interface SuggestionGroup {
  kind: OrganiseKind
  name: string
  /** Whether the reader has no such shelf, or no highlight with the tag. */
  isNew: boolean
  items: SuggestedItem[]
}

/** How a run stands, with how many items have suggestions waiting: what a page left open asks for again. */
export interface OrganiseProgress {
  run: OrganiseRunView
  proposed: number
}

export interface OrganisePageView extends OrganiseProgress {
  /**
   * The model that answers: the provider, and a listed model's id or the endpoint's model; null with neither. `key`
   * stands for it in the forms, which start nothing once another model would answer.
   */
  answers: { provider: AiProvider; model: string; key: string } | null
  scopes: OrganiseScopeView[]
  /** How many items were asked about and have nothing left to suggest. */
  settled: number
  /** Whether as many suggestions wait as may. */
  full: boolean
  /** Whether there is anything for Clear to forget. */
  clearable: boolean
  /** The book the page was opened for, when it is the reader's; `settled` when it has nothing left to suggest. */
  book: { id: string; title: string; href: string; plan: PressPlan | null; settled: boolean } | null
  groups: SuggestionGroup[]
}

/** What the page's forms come back with in its address: what was done, or why it wasn't. */
export const ORGANISE_DONE = [
  'started',
  'continued',
  'stopped',
  'shelved',
  'tagged',
  'tagged-full',
  'dismissed',
  'cleared',
] as const
export const ORGANISE_ERRORS = [
  'no_key',
  'model_changed',
  'busy',
  'nothing',
  'review',
  'missing',
  'none',
  'gone',
  'smart-shelf',
  'limit-shelves',
  'limit-books',
  'full-tags',
  'invalid',
  'unavailable',
] as const
export type OrganiseDone = (typeof ORGANISE_DONE)[number]
export type OrganiseError = (typeof ORGANISE_ERRORS)[number]
