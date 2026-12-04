import '@tanstack/react-start/server-only'
import { parseStatusBody, type StatusErrorCode } from '~/shared/reading-status/status'
import { noStoreJson } from '../auth.ts'
import { openBook } from '../books/book.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { statusView } from './read.ts'
import { readAgain, setStatus } from './store.ts'

const MAX_BODY_BYTES = 1024

const statuses = signedInEndpoints<StatusErrorCode>({ maxBytes: MAX_BODY_BYTES })

/** Sets a book's status, or reads a finished book again, and answers the status as the book's page shows it. */
export const handleReadingStatus = (request: Request) =>
  statuses.post(request, { log: 'reading status', parse: parseStatusBody }, async ({ session, db, input }) => {
    const { userId } = session
    const found = await openBook(db, userId, input.book)
    if (!found) return statuses.fail(404, 'not_found')
    const result =
      'intent' in input ? await readAgain(db, userId, found.ref) : await setStatus(db, userId, found.ref, input.status)
    if (result === 'missing') return statuses.fail(404, 'not_found')
    if (result === 'invalid') return statuses.fail(400, 'invalid')
    return noStoreJson(200, await statusView(db, userId, input.book))
  })
