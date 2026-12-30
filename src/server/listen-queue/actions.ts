import '@tanstack/react-start/server-only'
import {
  LISTEN_QUEUE,
  type QueueChange,
  type QueueErrorAnswer,
  type QueueErrorCode,
} from '../../shared/listen-queue/contract.ts'
import { MAX_QUEUE } from '../../shared/listen-queue/limits.ts'
import { playableRefs } from '../books/book.ts'
import { type BookRef, refFor } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { shelfOf } from '../shelves/store.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { queueItems } from './read.ts'
import { addToQueue, clearQueue, orderQueue, removeFromQueue } from './store.ts'

/** 200 slugs of up to 200 characters each, in JSON, with room to spare. */
const MAX_BODY_BYTES = 48 * 1024

const queue = signedInEndpoints<QueueErrorCode, QueueErrorAnswer>({ maxBytes: MAX_BODY_BYTES })
const { fail } = queue

type QueueAddInput = Extract<QueueChange, { intent: 'add' | 'add-shelf' }>

async function refsToAdd(db: Db, userId: number, input: QueueAddInput): Promise<BookRef[] | Response> {
  if (input.intent === 'add') {
    const asked = input.books.map(refFor)
    const refs = await playableRefs(db, userId, asked)
    return refs.length < asked.length ? fail(404, 'not_found') : refs
  }
  const shelf = await shelfOf(db, userId, input.shelf)
  if (!shelf) return fail(404, 'not_found')
  if (shelf.rules !== null) return fail(400, 'invalid')
  return playableRefs(db, userId, shelf.books)
}

/**
 * Changes the reader's listening queue and answers it as it now is. A book they can't play is 404, as is a shelf that
 * isn't theirs; a smart shelf is 400, as the library page, not the server, picks its books.
 */
export const handleQueueChange = (request: Request) =>
  queue.serve(LISTEN_QUEUE, request, { log: 'listen queue' }, async ({ session, db, input }) => {
    const { userId } = session
    switch (input.intent) {
      case 'add':
      case 'add-shelf': {
        const refs = await refsToAdd(db, userId, input)
        if (refs instanceof Response) return refs
        if ((await addToQueue(db, userId, refs, input.at)) === 'full') return fail(409, 'full', { max: MAX_QUEUE })
        break
      }
      case 'remove':
        await removeFromQueue(db, userId, refFor(input.book))
        break
      case 'order':
        await orderQueue(db, userId, input.books.map(refFor))
        break
      case 'clear':
        await clearQueue(db, userId)
        break
    }
    return { status: 200, answer: { items: await queueItems(db, userId) } }
  })
