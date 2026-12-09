import '@tanstack/react-start/server-only'
import type { QueueItem, QueueState } from '../../shared/listen-queue/contract.ts'
import { labelsFor } from '../books/book.ts'
import { slugOf } from '../books/ref.ts'
import type { Db } from '../db.ts'
import { signedInRead } from '../signed-in.ts'
import { listQueue } from './store.ts'

/**
 * The reader's queue as read aloud and Up next show it, first to play first. A book not ready, or gone from the
 * catalogue, is left out; its row stays and counts toward the limit. A deleted private book's row goes with it.
 */
export async function queueItems(db: Db, userId: number): Promise<QueueItem[]> {
  const refs = (await listQueue(db, userId)).map((row) => row.ref)
  const ids = refs.flatMap((ref) => (ref.userBookId === null ? [] : [ref.userBookId]))
  const [labels, articles] = await Promise.all([
    labelsFor(db, userId, refs),
    ids.length
      ? db<{ id: string }[]>`
          select id from user_books where id = any(${ids}::uuid[]) and user_id = ${userId} and article_url is not null`
      : [],
  ])
  const articleIds = new Set(articles.map((row) => row.id))
  return refs.flatMap((ref): QueueItem[] => {
    const book = slugOf(ref)
    const label = labels.get(book)
    if (!label || label.removed || label.href === null) return []
    const kind = ref.userBookId !== null && articleIds.has(ref.userBookId) ? 'article' : 'book'
    return [{ book, title: label.title, author: label.author, kind, href: label.href }]
  })
}

export const listenQueueState = (request: Request): Promise<QueueState> =>
  signedInRead(request, 'listen queue read', async ({ session, db }) => ({
    state: 'ready' as const,
    items: await queueItems(db, session.userId),
  }))
