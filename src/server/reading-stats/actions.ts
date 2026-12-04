import '@tanstack/react-start/server-only'
import type { FinishedErrorCode, GoalErrorCode } from '~/shared/reading-stats/contract'
import { dayIn } from '~/shared/reading-stats/days'
import { noStoreJson } from '../auth.ts'
import { openBook } from '../books/book.ts'
import { finishBook, unfinish } from '../reading-status/store.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { parseFinished, parseGoal, parseYearGoal } from './input.ts'
import { setGoal, setYearGoal } from './store.ts'

const MAX_BODY_BYTES = 1024

const stats = signedInEndpoints<GoalErrorCode | FinishedErrorCode>({ maxBytes: MAX_BODY_BYTES })

export const handleGoal = (request: Request) =>
  stats.post(request, { log: 'reading goal', parse: parseGoal }, async ({ session, db, input }) => {
    const fromDay = dayIn(new Date(), input.zone)
    await setGoal(db, session.userId, fromDay, input.minutes, input.zone)
    return noStoreJson(200, { goal: { minutes: input.minutes, fromDay } })
  })

/** Sets the current year's goal, the year being today's in the zone sent, so it turns at the reader's midnight. */
export const handleYearGoal = (request: Request) =>
  stats.post(request, { log: 'yearly goal', parse: parseYearGoal }, async ({ session, db, input }) => {
    const year = Number(dayIn(new Date(), input.zone).slice(0, 4))
    const { books, hours } = input
    await setYearGoal(db, session.userId, year, { books, hours }, input.zone)
    return noStoreJson(200, { goal: { year, books, hours } })
  })

export const handleFinished = (request: Request) =>
  stats.post(request, { log: 'finished book', parse: parseFinished }, async ({ session, db, input }) => {
    const { userId } = session
    const found = await openBook(db, userId, input.book)
    if (!found) return stats.fail(404, 'not_found')
    const { ref } = found
    if (!input.finished) {
      if ((await unfinish(db, userId, ref)) === 'missing') return stats.fail(404, 'not_found')
      return noStoreJson(200, { book: input.book, finished: false, added: false })
    }
    const result = await finishBook(db, userId, ref)
    if (result === 'missing') return stats.fail(404, 'not_found')
    return noStoreJson(200, { book: input.book, finished: true, added: result === 'added' })
  })
