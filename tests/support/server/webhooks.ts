import { WEBHOOK_EVENTS } from '~/shared/webhooks/contract'
import { raw } from './db-test'

/** Gives the reader a webhook for every event, so each change made queues a delivery. It is never sent to. */
export async function webhookFor(userId: number): Promise<void> {
  await raw`
    insert into webhooks (user_id, url, events, ciphertext, iv, auth_tag, kek_id)
    values (${userId}, 'https://hooks.example.com/folio',
      ${[...WEBHOOK_EVENTS]},
      ${Buffer.alloc(32, 3)}, ${Buffer.alloc(12, 1)}, ${Buffer.alloc(16, 2)}, 1)`
}

/** The deliveries waiting for the reader's webhooks, oldest first: each event and what it is about. */
export function queuedEvents(userId: number) {
  return raw<{ event: string; subject: string }[]>`
    select event, subject from webhook_deliveries
    join webhooks on webhooks.id = webhook_id
    where user_id = ${userId} order by webhook_deliveries.id`.then((rows) => rows.map((row) => ({ ...row })))
}
