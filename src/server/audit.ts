import '@tanstack/react-start/server-only'
import type { Db } from './db.ts'
import { type Limit, overLimit } from './rate-limit.ts'

export type AuditEvent =
  | 'login.succeeded'
  | 'login.failed'
  | 'login.locked'
  | 'logout'
  | 'sessions.revoked'
  | 'password.changed'
  | 'api_key.saved'
  | 'api_key.deleted'
  | 'api_key.rejected'
  | 'ai_endpoint.saved'
  | 'ai_endpoint.deleted'
  | 'ai_endpoint.rejected'
  | 'user.created'
  | 'user.disabled'
  | 'user.enabled'
  | 'user.unlocked'
  | 'user.deleted'
  | 'user.role_changed'
  | 'account.exported'
  | 'book.downloaded'
  | 'book.imported'
  | 'article.saved'
  | 'book.deleted'
  | 'book.searched'
  | 'book.removed'
  | 'ai_model.changed'
  | 'speech_model.changed'
  | 'book.asked'
  | 'book.xray_built'
  | 'note.ai_used'
  | 'book.details_changed'
  | 'book.cover_changed'
  | 'book.looked_up'
  | 'book.paired'
  | 'word.looked_up'
  | 'word.translated'
  | 'email.verification_sent'
  | 'email.verified'
  | 'email.removed'
  | 'email.bounced'
  | 'password.reset_requested'
  | 'signup.requested'
  | 'signup.refused'
  | 'invite.created'
  | 'invite.revoked'
  | 'passkey.added'
  | 'passkey.removed'
  | 'passkey.refused'
  | 'identity.linked'
  | 'identity.unlinked'
  | 'token.created'
  | 'token.revoked'
  | 'opds_key.created'
  | 'opds_key.revoked'
  | 'repo.added'
  | 'repo.refreshed'
  | 'repo.removed'
  | 'vocabulary.saving_changed'
  | 'ask.history_changed'
  | 'mail.received'
  | 'mail_address.created'
  | 'mail_address.removed'
  | 'feed.followed'
  | 'feed.unfollowed'

export async function recordEvent(
  db: Db,
  event: AuditEvent,
  { userId = null, ip = null, detail = {} }: { userId?: number | null; ip?: string | null; detail?: object },
): Promise<void> {
  await db`
    insert into audit_events (user_id, event, ip, detail)
    values (${userId}, ${event}, ${ip}, ${db.json(detail as never)})`
}

export async function sweepAuditEvents(db: Db): Promise<number> {
  const rows = await db`delete from audit_events where at < now() - interval '365 days'`
  return rows.count
}

export async function ipEventTimes(db: Db, ip: string, event: AuditEvent, since: Date): Promise<Date[]> {
  const rows = await db<{ at: Date }[]>`
    select at from audit_events where event = ${event} and ip = ${ip}::inet and at > ${since}::timestamptz`
  return rows.map((r) => r.at)
}

/** Whether `ip` has made `event` as often as `limit` allows in its window, up to now. */
export async function ipOverLimit(db: Db, ip: string, event: AuditEvent, limit: Limit): Promise<boolean> {
  const now = new Date()
  const times = await ipEventTimes(db, ip, event, new Date(now.getTime() - limit.windowMs))
  return overLimit(times, limit, now)
}
