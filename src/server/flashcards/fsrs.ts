import '@tanstack/react-start/server-only'
import { DefaultScheduler, type DefaultSchedulerCard, type DefaultSchedulerRevlog, Rating, S_MIN, State } from 'ts-fsrs'
import type { ReviewResult } from '~/shared/flashcards/schedule'
import { isObject } from '../../shared/lib/json-shape.ts'

/**
 * Folio's flashcard schedule, on ts-fsrs (https://github.com/open-spaced-repetition/ts-fsrs). Nothing else imports
 * the library: the stores keep its state as JSON and pass it through here.
 */

/** A card's FSRS state, as the scheduler reads and writes it. */
export type FsrsState = DefaultSchedulerCard<'FSRS-6'>
export type FsrsRevlog = DefaultSchedulerRevlog<'FSRS-6'>

/**
 * FSRS-6 pinned, as Anki runs it, so a library upgrade can't change the model under stored states. No short-term
 * learning steps, as reviews are a daily session per book, and no fuzz, so a due date can be stated. The options are
 * the 6.0.1 `DefaultSchedulerOptions` (README, "Configuration").
 */
const OPTIONS = {
  version: 'FSRS-6',
  desiredRetention: 0.9,
  enableShortTerm: false,
  enableFuzz: false,
  maximumInterval: 3650,
} as const

/** The FSRS scheduler, made once. Two processes: safe, as it holds only its fixed parameters. */
let scheduler: ReturnType<typeof DefaultScheduler<'FSRS-6'>> | null = null

/** The one scheduler, made on first use: `DefaultScheduler` answers a promise, as it loads the model. */
const theScheduler = () => {
  scheduler ??= DefaultScheduler<'FSRS-6'>(OPTIONS)
  return scheduler
}

const RATINGS = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy } as const

/** The grade as `flashcard_reviews` stores it: 1 Again, 2 Hard, 3 Good, 4 Easy. */
export const gradeNumber = (grade: ReviewResult): number => RATINGS[grade]

/** The card after a review graded `grade` at `now`, when it is next due, and the library's log of the review. */
export async function review(
  state: FsrsState,
  grade: ReviewResult,
  now: Date,
): Promise<{ state: FsrsState; dueAt: Date; revlog: FsrsRevlog }> {
  const result = (await theScheduler()).review({ card: state, grade: RATINGS[grade], now })
  return { state: result.card, dueAt: result.card.dueAt, revlog: result.revlog }
}

/** A new card's starting state at `now`, the scheduler's own new card: for a highlight's first daily review (#94). */
export async function newState(now: Date, id: string): Promise<FsrsState> {
  return (await theScheduler()).newCard({ now, cardId: id })
}

/** A copy of the Leitner schedule's intervals, in days, for box 1 to 5: read only to seed a card's first FSRS state. */
export const SEED_INTERVAL_DAYS = [1, 3, 7, 16, 35] as const

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The starting state of a card never reviewed under FSRS, from its Leitner `box`. Box 0 is a new card. Box n is a
 * card in review whose stability is the box's interval, with the difficulty FSRS gives a first Good, last reviewed
 * at `reviewedAt` (or, when that is missing, the box's interval before it fell due). It stays due at `dueAt`, so no
 * card falls due early or late on the switch.
 */
export async function seedFromBox(
  box: number,
  reviewedAt: Date | null,
  dueAt: Date,
  cardId: string,
): Promise<FsrsState> {
  const fsrs = await theScheduler()
  const fresh = fsrs.newCard({ now: dueAt, cardId })
  const days = SEED_INTERVAL_DAYS[Math.min(Math.trunc(box), SEED_INTERVAL_DAYS.length) - 1]
  if (days === undefined) return fresh
  const firstGood = fsrs.review({ card: fresh, grade: Rating.Good, now: dueAt }).card
  return {
    ...fresh,
    state: State.Review,
    scheduleStatus: 'review',
    stability: days,
    difficulty: firstGood.difficulty,
    lastReviewAt: reviewedAt ?? new Date(dueAt.getTime() - days * DAY_MS),
    reps: Math.trunc(box),
    scheduledDays: days,
  }
}

const SCHEDULE_STATUSES = ['new', 'learning', 'review'] as const
const STATES = [State.New, State.Learning, State.Review, State.Relearning] as const

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** The lowest difficulty FSRS gives a card it has reviewed; below it, as below `S_MIN` stability, it refuses the card. */
const D_MIN = 1

/** Whether the scheduler takes this memory: a card it has reviewed needs at least its minimum stability and difficulty. */
const reviewable = (state: State, stability: number, difficulty: number) =>
  state === State.New || (stability >= S_MIN && difficulty >= D_MIN)
const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0

function dateOf(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * A stored state read back: the JSON checked field by field against the library's FSRS-6 card, with its dates made
 * dates again. Null for anything that isn't one, or that the scheduler would refuse to review.
 */
export function parseState(value: unknown): FsrsState | null {
  if (!isObject(value)) return null
  const { stability, difficulty, state, scheduleStatus, cardId, reps, lapses, scheduledDays, learningStep } = value
  const dueAt = dateOf(value.dueAt)
  const lastReviewAt = value.lastReviewAt === null ? null : dateOf(value.lastReviewAt)
  const status = SCHEDULE_STATUSES.find((s) => s === scheduleStatus)
  const known = STATES.find((s) => s === state)
  if (
    !isNumber(stability) ||
    !isNumber(difficulty) ||
    known === undefined ||
    !status ||
    !dueAt ||
    (value.lastReviewAt !== null && !lastReviewAt) ||
    typeof cardId !== 'string' ||
    !isCount(reps) ||
    !isCount(lapses) ||
    !isCount(scheduledDays) ||
    !isCount(learningStep) ||
    !reviewable(known, stability, difficulty)
  )
    return null
  return {
    stability,
    difficulty,
    state: known,
    scheduleStatus: status,
    dueAt,
    lastReviewAt,
    cardId,
    reps,
    lapses,
    scheduledDays,
    learningStep,
  } satisfies FsrsState
}
