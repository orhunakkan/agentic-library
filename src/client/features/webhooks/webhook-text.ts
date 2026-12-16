import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { LIMITED_MESSAGE } from '~/client/features/account/access-token-text'
import { FAILED_MESSAGE, WRONG_PASSWORD_MESSAGE } from '~/client/features/account/account-messages'
import type { AddProblem } from '~/server/webhooks/actions'
import {
  type DeliveryEvent,
  type DeliveryProblem,
  MAX_WEBHOOKS,
  type WebhookDeliveryView,
  type WebhookEvent,
  type WebhookPause,
} from '~/shared/webhooks/contract'

/** Kept out of the messages' text, so no translation changes it. */
const https = 'https://'
const max = MAX_WEBHOOKS

/** What the page's forms come back with in its address: what was done, or why it wasn't. */
export const WEBHOOK_NOTICES = [
  'events',
  'tested',
  'resumed',
  'removed',
  'invalid',
  'missing',
  'unavailable',
  'current',
  'locked',
  'test-failed',
  'test-limit',
  'no-events',
] as const

export type WebhookNotice = (typeof WEBHOOK_NOTICES)[number]

const DONE: readonly WebhookNotice[] = ['events', 'tested', 'resumed', 'removed']

export const isDone = (notice: WebhookNotice) => DONE.includes(notice)

const NO_EVENTS = msg`Choose at least one event.`

export const NOTICE_MESSAGES: Record<WebhookNotice, MessageDescriptor> = {
  events: msg`Events saved.`,
  tested: msg`The test was delivered.`,
  resumed: msg`Resumed. What waited, and what failed in the last seven days, is being sent now.`,
  removed: msg`Webhook removed. Nothing more is sent to it.`,
  invalid: FAILED_MESSAGE,
  missing: msg`That webhook wasn’t found, or there was nothing to change. The list below is up to date.`,
  unavailable: FAILED_MESSAGE,
  current: WRONG_PASSWORD_MESSAGE,
  locked: LIMITED_MESSAGE,
  'test-failed': msg`The test wasn’t delivered. The webhook’s latest deliveries say why.`,
  'test-limit': msg`You’ve sent ten tests in the last hour. Try again later.`,
  'no-events': NO_EVENTS,
}

/** For an account with no password, in place of a wrong one: a confirmation covers one change, for 5 minutes. */
export const CONFIRM_AGAIN = msg`Your confirmation ran out. Confirm again first.`

export const FULL_MESSAGE = msg`You have ${max} webhooks. Remove one to add another.`

export const ADD_MESSAGES: Record<AddProblem, MessageDescriptor> = {
  url: msg`Give a whole address, such as ${https}example.com/hook, without a username, a password or a # part.`,
  scheme: msg`Use an address that starts with ${https}.`,
  address: msg`This server doesn’t send to private or reserved addresses.`,
  'own-host': msg`That is Folio’s own address. Give the address of the service that receives the events.`,
  events: NO_EVENTS,
  limit: FULL_MESSAGE,
  current: WRONG_PASSWORD_MESSAGE,
  locked: LIMITED_MESSAGE,
}

const ADDRESS_PROBLEMS: readonly AddProblem[] = ['url', 'scheme', 'address', 'own-host']

/** Whether a refusal is about the address typed, which is then marked. */
export const isAddressProblem = (problem: AddProblem) => ADDRESS_PROBLEMS.includes(problem)

/** An event as a form offers it. */
export const EVENT_CHOICES: Record<WebhookEvent, MessageDescriptor> = {
  'highlight.created': msg`I make a highlight`,
  'highlight.updated': msg`I change a highlight`,
  'highlight.deleted': msg`I delete a highlight`,
  'article.saved': msg`I save an article`,
}

/** An event as a delivery names it. */
export const EVENT_NAMES: Record<DeliveryEvent, MessageDescriptor> = {
  'highlight.created': msg`Highlight made`,
  'highlight.updated': msg`Highlight changed`,
  'highlight.deleted': msg`Highlight deleted`,
  'article.saved': msg`Article saved`,
  ping: msg`Test`,
}

export const PAUSE_MESSAGES: Record<WebhookPause, MessageDescriptor> = {
  failing: msg`Paused, because its address didn’t take an event in eight tries over two days.`,
  gone: msg`Paused, because its address answered that it’s gone (410).`,
  full: msg`Paused, because too many events were waiting for it. Resume sends them, and it pauses again if more come before there is room.`,
  reset: msg`Paused, because your password was reset. Check that this address is yours before you resume it.`,
}

const PROBLEM_MESSAGES: Record<DeliveryProblem, MessageDescriptor> = {
  scheme: msg`This server only sends to ${https} addresses.`,
  address: msg`The address is private or reserved, and this server doesn’t send there.`,
  own_host: msg`The address is Folio’s own.`,
  redirect: msg`The address answered with a redirect, which Folio doesn’t follow.`,
  timeout: msg`The address didn’t answer in 10 seconds.`,
  unreachable: msg`Folio couldn’t reach the address.`,
  internal: msg`Something went wrong in Folio.`,
}

/** How a delivery stands, and what it waits for while its webhook is paused. */
export function outcomeText({ outcome, attempts }: WebhookDeliveryView, paused: boolean): MessageDescriptor {
  if (outcome === 'delivered') return msg`Delivered`
  if (outcome === 'failed') return msg`Failed`
  if (outcome === 'skipped') return msg`Skipped`
  if (paused) return msg`Waiting until you resume`
  return attempts === 0 ? msg`Waiting to be sent` : msg`Trying again`
}

/** What the last try came to, or null before one. */
export function reasonText({ outcome, status, problem }: WebhookDeliveryView): MessageDescriptor | null {
  if (outcome === 'skipped') return msg`What it was about was deleted before it was sent.`
  if (problem) return PROBLEM_MESSAGES[problem]
  return status === null ? null : msg`The address answered ${status}.`
}
