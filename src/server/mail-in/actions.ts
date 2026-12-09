import '@tanstack/react-start/server-only'
import { type ArticleErrorCode, mailArticleUrl } from '../../shared/articles/contract.ts'
import { exactly, isObject } from '../../shared/lib/json-shape.ts'
import type { MailItemView, MailOpen } from '../../shared/mail-in/contract.ts'
import { isUuid } from '../../shared/uuid.ts'
import { pictureAddresses } from '../articles/page.ts'
import { hold } from '../articles/pending.ts'
import { noStoreJson } from '../auth.ts'
import type { Db } from '../db.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { findArticle } from '../user-books.ts'
import { sweepMailItems } from './receive.ts'

const BODY_BYTES = 1024

const mail = signedInEndpoints<ArticleErrorCode>({ maxBytes: BODY_BYTES })
const { fail } = mail

/** The `{ id }` every waiting-mail endpoint takes: one of the reader's items. */
function idOf(value: unknown): { id: string } | null {
  return isObject(value) && exactly(value, ['id']) && typeof value.id === 'string' && isUuid(value.id)
    ? { id: value.id }
    : null
}

interface ItemRow {
  id: string
  kind: 'newsletter' | 'file'
  subject: string
  sender_name: string
  sender_address: string
  received_at: Date
  bytes: number
  file_name: string | null
}

const viewOf = (row: ItemRow): MailItemView => ({
  id: row.id,
  kind: row.kind,
  subject: row.subject,
  sender: { name: row.sender_name, address: row.sender_address },
  receivedAt: row.received_at.toISOString(),
  bytes: row.bytes,
  fileName: row.file_name,
})

/** The reader's waiting items of one kind, oldest first, after sweeping those past 30 days. */
export async function listMailItems(db: Db, userId: number, kind: MailItemView['kind']): Promise<MailItemView[]> {
  await sweepMailItems(db, userId)
  const rows = await db<ItemRow[]>`
    select id, kind, subject, sender_name, sender_address, received_at, bytes, file_name from mail_items
    where user_id = ${userId} and kind = ${kind}
    order by received_at, id`
  return rows.map(viewOf)
}

/**
 * Opens one of the reader's waiting newsletters for the article saver, as a fetched page at its mid: address: the
 * picture proxy and the article save endpoints then work unchanged. Only absolute http and https pictures are held.
 */
export const handleMailOpen = (request: Request) =>
  mail.post(request, { log: 'mail open', parse: idOf }, async ({ session, db, input }) => {
    const { userId } = session
    const [item] = await db<
      { message_id: string; html: string; subject: string; sender_name: string; sender_address: string }[]
    >`
      select message_id, html, subject, sender_name, sender_address from mail_items
      where id = ${input.id} and user_id = ${userId} and kind = 'newsletter'`
    if (!item) return fail(404, 'not_found')
    const finalUrl = mailArticleUrl(item.message_id)
    const saved = await findArticle(db, userId, finalUrl)
    if (saved) return fail(409, 'exists', { id: saved })
    const answer: MailOpen = {
      fetch: hold(userId, finalUrl, pictureAddresses(item.html, finalUrl)),
      finalUrl,
      html: item.html,
      subject: item.subject,
      sender: { name: item.sender_name, address: item.sender_address },
    }
    return noStoreJson(200, answer)
  })

/** Deletes one of the reader's waiting items, a newsletter or a file. */
export const handleMailDiscard = (request: Request) =>
  mail.post(request, { log: 'mail discard', parse: idOf }, async ({ session, db, input }) => {
    const deleted = await db`delete from mail_items where id = ${input.id} and user_id = ${session.userId}`
    return deleted.count ? noStoreJson(200, {}) : fail(404, 'not_found')
  })
