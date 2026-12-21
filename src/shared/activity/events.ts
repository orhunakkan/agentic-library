/**
 * Every event `src/server/audit.ts` records in `audit_events`, for the Activity page's event filter and for
 * `recordEvent`'s type.
 */
export const AUDIT_EVENTS = [
  'login.succeeded',
  'login.failed',
  'login.locked',
  'login.code_required',
  'logout',
  'sessions.revoked',
  'password.changed',
  'api_key.saved',
  'api_key.deleted',
  'api_key.rejected',
  'ai_endpoint.saved',
  'ai_endpoint.deleted',
  'ai_endpoint.rejected',
  'user.created',
  'user.disabled',
  'user.enabled',
  'user.unlocked',
  'user.deleted',
  'user.role_changed',
  'account.exported',
  'book.downloaded',
  'book.imported',
  'article.saved',
  'article.save_failed',
  'article.summarised',
  'article.summary_changed',
  'article.filing_changed',
  'library.organised',
  'book.deleted',
  'book.searched',
  'book.removed',
  'ai_model.changed',
  'speech_model.changed',
  'book.asked',
  'book.xray_built',
  'note.ai_used',
  'book.details_changed',
  'book.cover_changed',
  'book.looked_up',
  'book.title_lookup_changed',
  'book.paired',
  'book.transcript_started',
  'book.transcript_ended',
  'word.looked_up',
  'word.translated',
  'ai.reported',
  'email.verification_sent',
  'email.verified',
  'email.removed',
  'email.bounced',
  'password.reset_requested',
  'signup.requested',
  'signup.refused',
  'invite.created',
  'invite.revoked',
  'passkey.added',
  'passkey.removed',
  'passkey.refused',
  'two_step.enabled',
  'two_step.disabled',
  'two_step.recovery_renewed',
  'two_step.recovery_used',
  'identity.linked',
  'identity.unlinked',
  'identity.link_refused',
  'token.created',
  'token.revoked',
  'opds_key.created',
  'opds_key.revoked',
  'connected_app.added',
  'connected_app.removed',
  'repo.added',
  'repo.refreshed',
  'repo.removed',
  'vocabulary.saving_changed',
  'ask.history_changed',
  'mail.received',
  'mail_address.created',
  'mail_address.removed',
  'feed.followed',
  'feed.unfollowed',
  'webhook.added',
  'webhook.events_changed',
  'webhook.removed',
  'webhook.paused',
  'webhook.resumed',
  'webhook.secret_renewed',
  'activity.exported',
] as const

export type AuditEvent = (typeof AUDIT_EVENTS)[number]

/** Whether `value` is an event Folio records. */
export const isAuditEvent = (value: unknown): value is AuditEvent =>
  typeof value === 'string' && (AUDIT_EVENTS as readonly string[]).includes(value)

/** The group an event is in: its name up to and including the dot, as `login.` for `login.failed`. */
const groupOf = (event: string) => event.slice(0, event.indexOf('.') + 1)

/**
 * The groups of events the Activity page can narrow to at once, as prefixes such as `login.`: each one shared by more
 * than one event, in the order they are first listed.
 */
export const EVENT_GROUPS: readonly string[] = [...new Set(AUDIT_EVENTS.map(groupOf))].filter(
  (group) => group !== '' && AUDIT_EVENTS.filter((event) => event.startsWith(group)).length > 1,
)
