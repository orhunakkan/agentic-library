import '@tanstack/react-start/server-only'
import type { EndpointUrlProblem } from '../../shared/ai-endpoint/url.ts'
import {
  MAX_WEBHOOKS,
  readWebhookEvents,
  readWebhookUrl,
  WEBHOOK_EVENTS,
  type WebhookEvent,
  type WebhookView,
} from '../../shared/webhooks/contract.ts'
import { isOwnHost } from '../ai-endpoint/guarded-fetch.ts'
import { recordEvent } from '../audit.ts'
import { requestIp, seeOther } from '../auth.ts'
import { getConfig } from '../config.ts'
import { recheckPassword } from '../current-password.ts'
import { getDb, type Pool } from '../db.ts'
import { formField } from '../json-body.ts'
import { takePace } from '../pace.ts'
import { isReauthenticated, type SessionUser } from '../sessions.ts'
import { signedInForm } from '../signed-in.ts'
import { findUserById } from '../users.ts'
import { sendTest } from './deliver.ts'
import { nudgeWebhooks } from './schedule.ts'
import { addWebhook, listWebhooks, removeWebhook, renewSecret, resume, setEvents } from './store.ts'

/** Why a webhook wasn't added. */
export type AddProblem = EndpointUrlProblem | 'own-host' | 'events' | 'limit' | 'current' | 'locked'

/**
 * What a form on the Webhooks page shows in its own answer. A secret, as that is the only place it can be read; and a
 * refused new webhook with what was typed, as its address may carry a token and so can't go in the page's own.
 */
export type WebhookShown =
  | { kind: 'secret'; secret: string; renewed: boolean }
  | { kind: 'refused'; problem: AddProblem; url: string; events: WebhookEvent[] }

const PAGE = '/account/webhooks'
const done = (status: 'events' | 'tested' | 'resumed' | 'removed') => seeOther(`${PAGE}?status=${status}`)
const failed = (
  error: 'invalid' | 'missing' | 'no-events' | 'current' | 'locked' | 'test-failed' | 'test-limit',
): Response => seeOther(`${PAGE}?error=${error}`)

interface FormRequest {
  db: Pool
  session: SessionUser
  form: FormData
  ip: string | null
}

/** Asks for the password again, as a webhook sends highlights away: a stolen session alone can't add or re-key one. */
async function confirmed({ db, session, form, ip }: FormRequest): Promise<'ok' | 'current' | 'locked'> {
  const check = await recheckPassword(db, session, formField(form, 'current'), ip, 'webhook')
  return check === 'wrong' ? 'current' : check
}

/** The address a form gave, when this server may send to it, or why not. */
function addressOf(text: string): { ok: true; url: string } | { ok: false; problem: AddProblem } {
  const { webhookPrivate, appOrigin } = getConfig()
  const read = readWebhookUrl(text, { allowPrivate: webhookPrivate })
  if (read.ok && isOwnHost(new URL(read.url), [new URL(appOrigin).host], webhookPrivate))
    return { ok: false, problem: 'own-host' }
  return read
}

/** Adds a webhook. The password is checked last, so a mistyped address doesn't use up a single sign-on confirmation. */
async function add(request: FormRequest): Promise<WebhookShown> {
  const { db, session, form, ip } = request
  const typed = form.getAll('event')
  const url = formField(form, 'url')
  const refused = (problem: AddProblem): WebhookShown => ({
    kind: 'refused',
    problem,
    url,
    events: WEBHOOK_EVENTS.filter((event) => typed.includes(event)),
  })
  const address = addressOf(url)
  if (!address.ok) return refused(address.problem)
  const events = readWebhookEvents(typed)
  if (!events) return refused('events')
  if ((await listWebhooks(db, session.userId)).length >= MAX_WEBHOOKS) return refused('limit')
  const check = await confirmed(request)
  if (check !== 'ok') return refused(check)
  const added = await addWebhook(db, session.userId, { url: address.url, events })
  if (added === 'limit') return refused('limit')
  const { host } = new URL(address.url)
  await recordEvent(db, 'webhook.added', { userId: session.userId, ip, detail: { id: added.id, host } })
  return { kind: 'secret', secret: added.secret, renewed: false }
}

/** Replaces a webhook's secret. Whether it is the reader's is checked first, so a stale page doesn't ask in vain. */
async function renew(request: FormRequest, id: string): Promise<Response | WebhookShown> {
  const { db, session, ip } = request
  if (!(await listWebhooks(db, session.userId)).some((webhook) => webhook.id === id)) return failed('missing')
  const check = await confirmed(request)
  if (check !== 'ok') return failed(check)
  const secret = await renewSecret(db, session.userId, id)
  if (!secret) return failed('missing')
  await recordEvent(db, 'webhook.secret_renewed', { userId: session.userId, ip, detail: { id } })
  return { kind: 'secret', secret, renewed: true }
}

async function test({ db, session }: FormRequest, id: string): Promise<Response> {
  if (await takePace(db, 'webhook-test', String(session.userId))) return failed('test-limit')
  const sent = await sendTest(db, session.userId, id)
  if (!sent) return failed('missing')
  return sent === 'delivered' ? done('tested') : failed('test-failed')
}

/**
 * The Webhooks page's forms, plain posts so they work without JavaScript: add a webhook, change its events, renew its
 * secret, send a test, resume a paused one, or remove one. Answers where to go, or what the page shows.
 */
export function handleWebhooks(request: Request): Promise<Response | WebhookShown> {
  return signedInForm<WebhookShown>(request, { log: 'webhooks', next: PAGE }, async ({ session, db, form }) => {
    if (!getConfig().kek) return seeOther(PAGE)
    const { userId } = session
    const ip = requestIp(request)
    const call: FormRequest = { db, session, form, ip }
    const id = formField(form, 'id')
    switch (formField(form, 'intent')) {
      case 'add':
        return add(call)
      case 'renew':
        return renew(call, id)
      case 'test':
        return test(call, id)
      case 'events': {
        const events = readWebhookEvents(form.getAll('event'))
        if (!events) return failed('no-events')
        if (!(await setEvents(db, userId, id, events))) return failed('missing')
        await recordEvent(db, 'webhook.events_changed', { userId, ip, detail: { id, events } })
        return done('events')
      }
      case 'resume': {
        if (!(await resume(db, userId, id))) return failed('missing')
        await recordEvent(db, 'webhook.resumed', { userId, ip, detail: { id } })
        nudgeWebhooks()
        return done('resumed')
      }
      case 'remove': {
        const url = await removeWebhook(db, userId, id)
        if (url === null) return failed('missing')
        await recordEvent(db, 'webhook.removed', { userId, ip, detail: { id, host: new URL(url).host } })
        return done('removed')
      }
      default:
        return failed('invalid')
    }
  })
}

export interface WebhooksPageData {
  /** False on a server with no KEK, which can't keep a signing secret. */
  on: boolean
  username: string
  /** Whether this server sends to private addresses and plain http, so the page can say what an address may be. */
  privateAllowed: boolean
  /** For an account with no password: how it confirms a change instead, as the account page has it. */
  confirmation: { name: string | null; confirmed: boolean } | null
  webhooks: WebhookView[]
}

/** What the Webhooks page shows: the reader's webhooks with their newest deliveries, never a secret. */
export async function webhooksPage(session: SessionUser): Promise<WebhooksPageData> {
  const db = getDb()
  const { kek, webhookPrivate, oidc } = getConfig()
  const { sessionTokenHash } = session
  const [user, webhooks, reauthenticated] = await Promise.all([
    findUserById(db, session.userId),
    listWebhooks(db, session.userId),
    sessionTokenHash ? isReauthenticated(db, sessionTokenHash) : false,
  ])
  return {
    on: kek !== null,
    username: session.username,
    privateAllowed: webhookPrivate,
    confirmation: user?.passwordHash ? null : { name: oidc?.name ?? null, confirmed: reauthenticated },
    webhooks,
  }
}
