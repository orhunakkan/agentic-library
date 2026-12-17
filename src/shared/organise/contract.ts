import type { AskErrorCode } from '../ask/events.ts'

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
