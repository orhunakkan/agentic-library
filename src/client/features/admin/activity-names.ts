import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { type AuditEvent, isAuditEvent } from '~/shared/activity/events'

/**
 * Each event's name as the Activity page shows it. In English it is the name Folio records, which the filter and the
 * CSV download use too; a translation may name the event in words instead.
 */
const EVENT_NAMES: Record<AuditEvent, MessageDescriptor> = {
  'login.succeeded': msg({ message: 'login.succeeded', context: 'activity event' }),
  'login.failed': msg({ message: 'login.failed', context: 'activity event' }),
  'login.locked': msg({ message: 'login.locked', context: 'activity event' }),
  'login.code_required': msg({ message: 'login.code_required', context: 'activity event' }),
  logout: msg({ message: 'logout', context: 'activity event' }),
  'sessions.revoked': msg({ message: 'sessions.revoked', context: 'activity event' }),
  'password.changed': msg({ message: 'password.changed', context: 'activity event' }),
  'api_key.saved': msg({ message: 'api_key.saved', context: 'activity event' }),
  'api_key.deleted': msg({ message: 'api_key.deleted', context: 'activity event' }),
  'api_key.rejected': msg({ message: 'api_key.rejected', context: 'activity event' }),
  'ai_endpoint.saved': msg({ message: 'ai_endpoint.saved', context: 'activity event' }),
  'ai_endpoint.deleted': msg({ message: 'ai_endpoint.deleted', context: 'activity event' }),
  'ai_endpoint.rejected': msg({ message: 'ai_endpoint.rejected', context: 'activity event' }),
  'user.created': msg({ message: 'user.created', context: 'activity event' }),
  'user.disabled': msg({ message: 'user.disabled', context: 'activity event' }),
  'user.enabled': msg({ message: 'user.enabled', context: 'activity event' }),
  'user.unlocked': msg({ message: 'user.unlocked', context: 'activity event' }),
  'user.deleted': msg({ message: 'user.deleted', context: 'activity event' }),
  'user.role_changed': msg({ message: 'user.role_changed', context: 'activity event' }),
  'account.exported': msg({ message: 'account.exported', context: 'activity event' }),
  'book.downloaded': msg({ message: 'book.downloaded', context: 'activity event' }),
  'book.imported': msg({ message: 'book.imported', context: 'activity event' }),
  'article.saved': msg({ message: 'article.saved', context: 'activity event' }),
  'article.save_failed': msg({ message: 'article.save_failed', context: 'activity event' }),
  'article.summarised': msg({ message: 'article.summarised', context: 'activity event' }),
  'article.summary_changed': msg({ message: 'article.summary_changed', context: 'activity event' }),
  'article.filing_changed': msg({ message: 'article.filing_changed', context: 'activity event' }),
  'library.organised': msg({ message: 'library.organised', context: 'activity event' }),
  'book.deleted': msg({ message: 'book.deleted', context: 'activity event' }),
  'book.searched': msg({ message: 'book.searched', context: 'activity event' }),
  'book.removed': msg({ message: 'book.removed', context: 'activity event' }),
  'ai_model.changed': msg({ message: 'ai_model.changed', context: 'activity event' }),
  'speech_model.changed': msg({ message: 'speech_model.changed', context: 'activity event' }),
  'book.asked': msg({ message: 'book.asked', context: 'activity event' }),
  'book.xray_built': msg({ message: 'book.xray_built', context: 'activity event' }),
  'note.ai_used': msg({ message: 'note.ai_used', context: 'activity event' }),
  'book.details_changed': msg({ message: 'book.details_changed', context: 'activity event' }),
  'book.cover_changed': msg({ message: 'book.cover_changed', context: 'activity event' }),
  'book.looked_up': msg({ message: 'book.looked_up', context: 'activity event' }),
  'book.title_lookup_changed': msg({ message: 'book.title_lookup_changed', context: 'activity event' }),
  'book.paired': msg({ message: 'book.paired', context: 'activity event' }),
  'book.transcript_started': msg({ message: 'book.transcript_started', context: 'activity event' }),
  'book.transcript_ended': msg({ message: 'book.transcript_ended', context: 'activity event' }),
  'word.looked_up': msg({ message: 'word.looked_up', context: 'activity event' }),
  'word.translated': msg({ message: 'word.translated', context: 'activity event' }),
  'ai.reported': msg({ message: 'ai.reported', context: 'activity event' }),
  'email.verification_sent': msg({ message: 'email.verification_sent', context: 'activity event' }),
  'email.verified': msg({ message: 'email.verified', context: 'activity event' }),
  'email.removed': msg({ message: 'email.removed', context: 'activity event' }),
  'email.bounced': msg({ message: 'email.bounced', context: 'activity event' }),
  'password.reset_requested': msg({ message: 'password.reset_requested', context: 'activity event' }),
  'signup.requested': msg({ message: 'signup.requested', context: 'activity event' }),
  'signup.refused': msg({ message: 'signup.refused', context: 'activity event' }),
  'invite.created': msg({ message: 'invite.created', context: 'activity event' }),
  'invite.revoked': msg({ message: 'invite.revoked', context: 'activity event' }),
  'passkey.added': msg({ message: 'passkey.added', context: 'activity event' }),
  'passkey.removed': msg({ message: 'passkey.removed', context: 'activity event' }),
  'passkey.refused': msg({ message: 'passkey.refused', context: 'activity event' }),
  'two_step.enabled': msg({ message: 'two_step.enabled', context: 'activity event' }),
  'two_step.disabled': msg({ message: 'two_step.disabled', context: 'activity event' }),
  'two_step.recovery_renewed': msg({ message: 'two_step.recovery_renewed', context: 'activity event' }),
  'two_step.recovery_used': msg({ message: 'two_step.recovery_used', context: 'activity event' }),
  'identity.linked': msg({ message: 'identity.linked', context: 'activity event' }),
  'identity.unlinked': msg({ message: 'identity.unlinked', context: 'activity event' }),
  'identity.link_refused': msg({ message: 'identity.link_refused', context: 'activity event' }),
  'token.created': msg({ message: 'token.created', context: 'activity event' }),
  'token.revoked': msg({ message: 'token.revoked', context: 'activity event' }),
  'opds_key.created': msg({ message: 'opds_key.created', context: 'activity event' }),
  'opds_key.revoked': msg({ message: 'opds_key.revoked', context: 'activity event' }),
  'connected_app.added': msg({ message: 'connected_app.added', context: 'activity event' }),
  'connected_app.removed': msg({ message: 'connected_app.removed', context: 'activity event' }),
  'repo.added': msg({ message: 'repo.added', context: 'activity event' }),
  'repo.refreshed': msg({ message: 'repo.refreshed', context: 'activity event' }),
  'repo.removed': msg({ message: 'repo.removed', context: 'activity event' }),
  'vocabulary.saving_changed': msg({ message: 'vocabulary.saving_changed', context: 'activity event' }),
  'ask.history_changed': msg({ message: 'ask.history_changed', context: 'activity event' }),
  'mail.received': msg({ message: 'mail.received', context: 'activity event' }),
  'mail_address.created': msg({ message: 'mail_address.created', context: 'activity event' }),
  'mail_address.removed': msg({ message: 'mail_address.removed', context: 'activity event' }),
  'feed.followed': msg({ message: 'feed.followed', context: 'activity event' }),
  'feed.unfollowed': msg({ message: 'feed.unfollowed', context: 'activity event' }),
  'webhook.added': msg({ message: 'webhook.added', context: 'activity event' }),
  'webhook.events_changed': msg({ message: 'webhook.events_changed', context: 'activity event' }),
  'webhook.removed': msg({ message: 'webhook.removed', context: 'activity event' }),
  'webhook.paused': msg({ message: 'webhook.paused', context: 'activity event' }),
  'webhook.resumed': msg({ message: 'webhook.resumed', context: 'activity event' }),
  'webhook.secret_renewed': msg({ message: 'webhook.secret_renewed', context: 'activity event' }),
  'activity.exported': msg({ message: 'activity.exported', context: 'activity event' }),
}

/**
 * Each group of events the filter offers, by its prefix, as the filter names it: in English the prefix itself, as in
 * `login.`, which the filter shows followed by `*`.
 */
const GROUP_NAMES: Record<string, MessageDescriptor> = {
  'login.': msg({ message: 'login.', context: 'activity event group' }),
  'password.': msg({ message: 'password.', context: 'activity event group' }),
  'api_key.': msg({ message: 'api_key.', context: 'activity event group' }),
  'ai_endpoint.': msg({ message: 'ai_endpoint.', context: 'activity event group' }),
  'user.': msg({ message: 'user.', context: 'activity event group' }),
  'article.': msg({ message: 'article.', context: 'activity event group' }),
  'book.': msg({ message: 'book.', context: 'activity event group' }),
  'word.': msg({ message: 'word.', context: 'activity event group' }),
  'email.': msg({ message: 'email.', context: 'activity event group' }),
  'signup.': msg({ message: 'signup.', context: 'activity event group' }),
  'invite.': msg({ message: 'invite.', context: 'activity event group' }),
  'passkey.': msg({ message: 'passkey.', context: 'activity event group' }),
  'two_step.': msg({ message: 'two_step.', context: 'activity event group' }),
  'identity.': msg({ message: 'identity.', context: 'activity event group' }),
  'token.': msg({ message: 'token.', context: 'activity event group' }),
  'opds_key.': msg({ message: 'opds_key.', context: 'activity event group' }),
  'connected_app.': msg({ message: 'connected_app.', context: 'activity event group' }),
  'repo.': msg({ message: 'repo.', context: 'activity event group' }),
  'mail_address.': msg({ message: 'mail_address.', context: 'activity event group' }),
  'feed.': msg({ message: 'feed.', context: 'activity event group' }),
  'webhook.': msg({ message: 'webhook.', context: 'activity event group' }),
}

/** A name with no translation, shown as it is: what Folio stored, for an event or group it no longer has. */
const asStored = (name: string): MessageDescriptor => ({ id: name, message: name })

/** An event's name, or the name as it was stored when Folio no longer records such an event. */
export const eventName = (event: string): MessageDescriptor =>
  isAuditEvent(event) ? EVENT_NAMES[event] : asStored(event)

/** A group of events' name, or its prefix as it is when it has no name. */
export const eventGroupName = (group: string): MessageDescriptor =>
  (Object.hasOwn(GROUP_NAMES, group) ? GROUP_NAMES[group] : undefined) ?? asStored(group)
