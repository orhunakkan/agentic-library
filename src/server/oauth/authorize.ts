import '@tanstack/react-start/server-only'
import { MAX_NEXT_LENGTH } from '../../shared/lib/safe-next.ts'
import type { TokenScope } from '../access-tokens/input.ts'
import { requestIp, seeOther, toSignIn } from '../auth.ts'
import { getConfig } from '../config.ts'
import { type Confirmation, confirmationFor, recheckPassword } from '../current-password.ts'
import type { Pool } from '../db.ts'
import { formField } from '../json-body.ts'
import { takePace } from '../pace.ts'
import type { SessionUser } from '../sessions.ts'
import { signedInForm, signedInRead } from '../signed-in.ts'
import { findUserById } from '../users.ts'
import { isLoopback, matchRedirect, type OauthClient, readClient } from './client-document.ts'
import { clientHost, createConnection } from './store.ts'
import { isMcpResource } from './token.ts'

/**
 * Where an app sends a reader to be let in to their library (`/oauth/authorize`): the page that asks, and the form it
 * posts. Both read the raw query, as the router's reading of one would turn a `state` of digits into a number. The form
 * carries that query back, and everything in it is checked again.
 */

const PAGE = '/oauth/authorize'
/** The longest `state` sent back, which leaves the rest of the request room in an address sign-in can return to. */
const MAX_STATE = 2000
/** An S256 challenge: 32 bytes in base64url. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/

/**
 * Why the page can't ask: the request names no app or address Folio can trust, its address is too long for signing in
 * to come back to, the reader opened too many, or Folio failed. It never sends the reader on.
 */
export type ConsentError = 'request' | 'too-long' | 'limited' | 'unavailable'

/** What the page shows: what the app asks for, or why it can't. */
export type ConsentShown =
  | { kind: 'error'; problem: ConsentError }
  | {
      /** The app and its address are good, but not the rest of what it sent. */
      kind: 'fault'
      clientHost: string
      returnHost: string
      /** The app's address with what went wrong, for the reader to go to: see `faulty`. */
      back: string
    }
  | {
      kind: 'ask'
      /** The query the app sent the reader with, which the page's forms carry. */
      request: string
      /** The address of the app's document, and its host, which say who it is; `name` is only what it calls itself. */
      clientId: string
      clientHost: string
      name: string
      /** The host the reader goes back to, with its port on their own computer. */
      returnHost: string
      loopback: boolean
      /** Whether the app asked to write, so the reader may let it. */
      asksWrite: boolean
      /** The choice to show: what the reader chose before a password was refused, and reading alone at first. */
      scope: TokenScope
      username: string
      /** For an account with no password: how it confirms instead. */
      confirmation: Confirmation | null
      problem: 'current' | 'locked' | null
    }

export interface ConsentOptions {
  /** Stands in for the web apps' documents are fetched from, in tests. */
  fetch?: typeof fetch
}

const failed = (problem: ConsentError): ConsentShown => ({ kind: 'error', problem })

/** The errors an app is sent back with (RFC 6749, and RFC 8707 for the resource). */
type AppError = 'access_denied' | 'invalid_request' | 'invalid_target' | 'unsupported_response_type'

/** A request whose app and address are good, so the reader may be sent back there. */
interface AppRequest {
  client: OauthClient
  redirectUri: string
  state: string | null
  params: URLSearchParams
}

/** The app's address, with the answer, what it asked to have back and who is answering (RFC 9207). */
function appAddress({ redirectUri, state }: AppRequest, answer: { code: string } | { error: AppError }): string {
  const url = new URL(redirectUri)
  const added = new URLSearchParams({
    ...answer,
    ...(state === null ? {} : { state }),
    iss: getConfig().appOrigin,
  }).toString()
  /** Added as text, so a query the app's address has already is kept as it is. */
  url.search = url.search ? `${url.search}&${added}` : added
  return url.href
}

/**
 * What a reader sees of a request with something wrong in it: a link to the app that tells it what, not a redirect. Any
 * app may have a document, so a redirect nobody asked for would let anyone's site be reached through a link to Folio
 * (RFC 9700, 4.11.2).
 */
const faulty = (app: AppRequest, error: AppError): ConsentShown => ({
  kind: 'fault',
  clientHost: clientHost(app.client.clientId),
  returnHost: new URL(app.redirectUri).host,
  back: appAddress(app, { error }),
})

/** Reads who is asking and where they are sent back to, or null when either is missing, given twice or not to be trusted. */
async function readApp(params: URLSearchParams, options: ConsentOptions): Promise<AppRequest | null> {
  const [clientId, ...otherIds] = params.getAll('client_id')
  const [redirectUri, ...otherUris] = params.getAll('redirect_uri')
  if (clientId === undefined || redirectUri === undefined || otherIds.length > 0 || otherUris.length > 0) return null
  const client = await readClient(clientId, options)
  if (!client || !matchRedirect(client.redirectUris, redirectUri)) return null
  return { client, redirectUri, state: params.get('state'), params }
}

/** What is wrong with the rest of a request, for its app to be told; null when nothing is. */
function faultIn({ params, state }: AppRequest): AppError | null {
  const names = [...params.keys()].filter((name) => name !== 'resource')
  if (new Set(names).size !== names.length) return 'invalid_request'
  if (params.get('response_type') !== 'code') return 'unsupported_response_type'
  if (params.get('code_challenge_method') !== 'S256' || !CHALLENGE.test(params.get('code_challenge') ?? ''))
    return 'invalid_request'
  if (state !== null && state.length > MAX_STATE) return 'invalid_request'
  return params.getAll('resource').every(isMcpResource) ? null : 'invalid_target'
}

/** The scopes Folio doesn't know are left out, as RFC 6749 allows: the token's answer says what was given. */
const asksToWrite = ({ params }: AppRequest) => (params.get('scope') ?? '').split(' ').includes('write')

/**
 * Checks a request to connect for a signed-in reader: the app's request when the page may ask, or what to answer
 * instead. It is counted first, as the app's document may have to be fetched.
 */
async function checked(
  db: Pool,
  { userId }: SessionUser,
  search: string,
  options: ConsentOptions,
): Promise<AppRequest | ConsentShown> {
  if (await takePace(db, 'oauth-authorize', String(userId))) return failed('limited')
  const app = await readApp(new URLSearchParams(search), options)
  if (!app) return failed('request')
  const fault = faultIn(app)
  return fault ? faulty(app, fault) : app
}

/** The page asking the reader, with the choice and the problem a refused form leaves it. */
async function ask(
  db: Pool,
  session: SessionUser,
  app: AppRequest,
  request: string,
  { scope, problem }: { scope: TokenScope; problem: 'current' | 'locked' | null },
): Promise<ConsentShown> {
  const back = new URL(app.redirectUri)
  return {
    kind: 'ask',
    request,
    clientId: app.client.clientId,
    clientHost: clientHost(app.client.clientId),
    name: app.client.name,
    returnHost: back.host,
    loopback: isLoopback(back),
    asksWrite: asksToWrite(app),
    scope,
    username: session.username,
    confirmation: await confirmationFor(db, session),
    problem,
  }
}

const isApp = (value: AppRequest | ConsentShown): value is AppRequest => 'client' in value

const tooLong = (search: string) => PAGE.length + search.length > MAX_NEXT_LENGTH

/** The page for a request an app sent, or why it can't ask. A signed-out reader signs in first. */
export async function showConsent(request: Request, options: ConsentOptions = {}): Promise<Response | ConsentShown> {
  const { search } = new URL(request.url)
  if (tooLong(search)) return failed('too-long')
  const shown = await signedInRead(
    request,
    'oauth authorize',
    async ({ session, db }) => {
      const app = await checked(db, session, search, options)
      return isApp(app) ? ask(db, session, app, search, { scope: 'read', problem: null }) : app
    },
    { signedOut: null, unavailable: failed('unavailable') },
  )
  return shown ?? toSignIn(`${PAGE}${search}`)
}

/**
 * The page's two forms. Cancel goes back to the app with `access_denied`. Allow asks for the password last, so a
 * request that can't be allowed doesn't use up a single sign-on confirmation, then makes the connection and goes back
 * with its code.
 */
export function handleConsent(request: Request, options: ConsentOptions = {}): Promise<Response | ConsentShown> {
  return signedInForm<ConsentShown>(
    request,
    { log: 'oauth consent', next: PAGE, failed: () => failed('unavailable') },
    async ({ session, db, form }) => {
      const search = formField(form, 'request')
      if (tooLong(search)) return failed('too-long')
      const app = await checked(db, session, search, options)
      if (!isApp(app)) return app
      const intent = formField(form, 'intent')
      if (intent === 'cancel') return seeOther(appAddress(app, { error: 'access_denied' }))
      if (intent !== 'allow') return failed('request')
      const scope: TokenScope = asksToWrite(app) && formField(form, 'scope') === 'write' ? 'write' : 'read'
      const ip = requestIp(request)
      const { sessionTokenHash } = session
      const reader = await findUserById(db, session.userId)
      if (!reader || !sessionTokenHash) return failed('request')
      const check = await recheckPassword(db, session, formField(form, 'current'), ip, 'connected app')
      if (check !== 'ok')
        return ask(db, session, app, search, { scope, problem: check === 'wrong' ? 'current' : 'locked' })
      const made = await createConnection(db, {
        userId: session.userId,
        clientId: app.client.clientId,
        name: app.client.name,
        scope,
        redirectUri: app.redirectUri,
        codeChallenge: app.params.get('code_challenge') as string,
        ip,
        by: { sessionTokenHash, passwordChangedAt: reader.passwordChangedAt },
      })
      return made ? seeOther(appAddress(app, { code: made.code })) : failed('request')
    },
  )
}
