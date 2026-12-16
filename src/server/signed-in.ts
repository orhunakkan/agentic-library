import '@tanstack/react-start/server-only'
import type { Endpoint, ErrorAnswer } from '../shared/lib/endpoint.ts'
import { scopeCovers, type TokenScope } from './access-tokens/input.ts'
import {
  type ApiCaller,
  apiCaller,
  loginHref,
  noStoreJson,
  seeOther,
  sessionForRequest,
  signedInCaller,
} from './auth.ts'
import { getDb, isDatabaseConfigured, type Pool } from './db.ts'
import { type JsonBodyProblem, PROBLEM_STATUS, readBytesBody, readForm, readJsonBody } from './json-body.ts'
import { logError } from './redact.ts'
import type { SessionUser } from './sessions.ts'

export interface Codes<C extends string> {
  signedOut: C
  invalid: C
  failed: C
  notFound?: C
  tooLarge?: C
}

const SNAKE = { signedOut: 'signed_out', invalid: 'invalid', notFound: 'not_found', failed: 'failed' } as const

type SnakeCode = (typeof SNAKE)[keyof typeof SNAKE]

export type Body = { json: number } | { bytes: number; types: readonly string[] } | 'none'

export interface RawBody {
  bytes: Uint8Array
  type: string
}

export type BodyValue<B extends Body> = B extends { bytes: number } ? RawBody : B extends 'none' ? undefined : unknown

export interface Gate {
  session: SessionUser
  db: Pool
  via: 'cookie' | 'token'
  tokenId: string | null
  /** The connected app calling, or null for any other caller. */
  appId: string | null
  /** The token's scope, or null for the cookie. */
  scope: TokenScope | null
}

function gateFor({ session, via, tokenId, appId, scope }: Omit<Gate, 'db'>): Gate {
  let db: Pool | undefined
  return {
    session,
    via,
    tokenId,
    appId,
    scope,
    get db() {
      db ??= getDb()
      return db
    },
  }
}

/** The gate's facts for a reader signed in by the cookie, which names no token and reaches everything. */
const byCookie = (session: SessionUser) =>
  ({ session, via: 'cookie', tokenId: null, appId: null, scope: null }) as const

export interface HandlerSpec<B extends Body, P, I> {
  log: string
  signedOut?: 401 | 404
  body?: B
  before?: (gate: Gate) => P | Response | Promise<P | Response>
  parse?: (value: BodyValue<B>, pre: P) => I | null | Response
}

/**
 * A group of endpoints. Cookie groups are same-origin and take the session cookie alone. API groups also take a
 * bearer token, and name the scope a token needs: a token whose scope doesn't cover it is refused by the gate. One with
 * `apps` takes a connected app's token as well, and has to check the `Origin` itself.
 */
export type Group<C extends string> = { maxBytes: number; codes?: Codes<C> } & (
  | { via?: 'cookie'; scope?: never; apps?: never }
  | { via: 'api'; scope: TokenScope; apps?: boolean }
)

/** The gate's refusal of a token whose scope doesn't cover the group's, as RFC 6750 says. */
export function insufficientScope(needed: TokenScope): Response {
  const response = noStoreJson(403, { error: 'insufficient_scope' })
  response.headers.set('www-authenticate', `Bearer error="insufficient_scope", scope="${needed}"`)
  return response
}

type Grouping<C extends string> = Group<C> & (SnakeCode extends C ? unknown : { codes: Codes<C> })

/** The extras a refusal with code `K` carries, from the group's error answers. */
type ExtraOf<E extends ErrorAnswer, K extends string> = E extends unknown
  ? K extends E['error']
    ? Omit<E, 'error'>
    : never
  : never

type ExtraArgs<X> = Record<never, never> extends X ? [extra?: X] : [extra: X]

/** What a handler answers on success: the endpoint's answer, with its status. */
export interface Answered<A> {
  status: number
  answer: A
}

export function signedInEndpoints<C extends string, E extends ErrorAnswer = { error: C } & Record<string, unknown>>(
  group: Grouping<C>,
) {
  const codes: Codes<C> = group.codes ?? (SNAKE as Codes<SnakeCode> as Codes<C>)
  /** The gate's own refusals, which carry no extras, so they skip `fail`'s per-code extras type. */
  const refusal = (status: number, error: C) => noStoreJson(status, { error })
  const fail = <K extends C>(status: number, error: K, ...[extra]: ExtraArgs<ExtraOf<E, K>>) =>
    noStoreJson(status, { error, ...extra })

  async function caller(request: Request, signedOut: () => Response): Promise<ApiCaller> {
    if (group.via !== 'api') {
      const who = await signedInCaller(request, signedOut)
      return who.ok ? { ok: true, ...byCookie(who.session) } : who
    }
    const who = await apiCaller(request, signedOut, group.apps)
    if (who.ok && who.scope !== null && !scopeCovers(who.scope, group.scope))
      return { ok: false, response: insufficientScope(group.scope) }
    return who
  }

  async function readBody(request: Request, body: Body): Promise<{ value: unknown } | Response> {
    if (body === 'none') return { value: undefined }
    if ('json' in body) {
      const read = await readJsonBody(request, body.json)
      return read.ok ? { value: read.value } : refuse(read.reason)
    }
    const read = await readBytesBody(request, body.bytes, body.types)
    return read.ok ? { value: { bytes: read.bytes, type: read.type } } : refuse(read.reason)
  }

  function refuse(problem: JsonBodyProblem): Response {
    const code = problem === 'too-large' ? (codes.tooLarge ?? codes.invalid) : codes.invalid
    return refusal(PROBLEM_STATUS[problem], code)
  }

  async function post<B extends Body = { json: number }, P = undefined, I = BodyValue<B>>(
    request: Request,
    spec: HandlerSpec<B, P, I>,
    work: (ctx: Gate & { pre: P; input: I }) => Promise<Response>,
  ): Promise<Response> {
    const signedOut = () =>
      spec.signedOut === 404 ? refusal(404, codes.notFound ?? codes.signedOut) : refusal(401, codes.signedOut)
    const who = await caller(request, signedOut)
    if (!who.ok) return who.response
    try {
      const gate = gateFor(who)
      const pre = spec.before ? await spec.before(gate) : (undefined as P)
      if (pre instanceof Response) return pre
      const body = await readBody(request, spec.body ?? { json: group.maxBytes })
      if (body instanceof Response) return body
      const input = spec.parse ? spec.parse(body.value as BodyValue<B>, pre) : (body.value as I)
      if (input === null) return refusal(400, codes.invalid)
      if (input instanceof Response) return input
      return await work(Object.assign(gate, { pre, input }))
    } catch (error) {
      logError(spec.log, error)
      return refusal(500, codes.failed)
    }
  }

  /** Serves one endpoint: its parser reads the body, and the handler answers with its answer type or a refusal. */
  function serve<B, I, A extends object, P = undefined>(
    endpoint: Endpoint<B, I, A, E>,
    request: Request,
    spec: Omit<HandlerSpec<{ json: number }, P, I>, 'body' | 'parse'>,
    work: (ctx: Gate & { pre: P; input: I }) => Promise<Answered<A> | Response>,
  ): Promise<Response> {
    return post(request, { ...spec, parse: endpoint.parse }, async (ctx) => {
      const reply = await work(ctx)
      return reply instanceof Response ? reply : noStoreJson(reply.status, reply.answer)
    })
  }

  return { fail, post, serve }
}

export const MAX_FORM_BYTES = 64 * 1024

export interface FormSpec<R = never> {
  log: string
  next: string
  /** The largest body taken, URL-encoded; `MAX_FORM_BYTES` when not given. */
  maxBytes?: number
  before?: (gate: Gate) => Response | undefined
  failed?: (form: FormData) => Response | R
}

/** Serves a signed-in form post. `work` answers with a response, or with an `R` for the route to render itself. */
export async function signedInForm<R = never>(
  request: Request,
  spec: FormSpec<R>,
  work: (ctx: Gate & { form: FormData }) => Promise<Response | R>,
): Promise<Response | R> {
  const who = await signedInCaller(request, () => seeOther(loginHref(spec.next)))
  if (!who.ok) return who.response
  let form: FormData | null = null
  try {
    const gate = gateFor(byCookie(who.session))
    const refused = spec.before?.(gate)
    if (refused) return refused
    form = await readForm(request, spec.maxBytes ?? MAX_FORM_BYTES)
    if (!form) return seeOther(`${spec.next}?error=invalid`)
    return await work(Object.assign(gate, { form }))
  } catch (error) {
    logError(spec.log, error)
    return form && spec.failed ? spec.failed(form) : seeOther(`${spec.next}?error=unavailable`)
  }
}

export async function signedInRead<R, S = { state: 'signed_out' }, U = { state: 'unavailable' }>(
  request: Request,
  log: string,
  work: (gate: Pick<Gate, 'session' | 'db'>) => Promise<R>,
  fallback: { signedOut?: S; unavailable?: U } = {},
): Promise<R | S | U> {
  const signedOut = 'signedOut' in fallback ? (fallback.signedOut as S) : ({ state: 'signed_out' } as S)
  const unavailable = 'unavailable' in fallback ? (fallback.unavailable as U) : ({ state: 'unavailable' } as U)
  if (!isDatabaseConfigured()) return signedOut
  try {
    const session = await sessionForRequest(request)
    if (!session) return signedOut
    return await work(gateFor(byCookie(session)))
  } catch (error) {
    logError(log, error)
    return unavailable
  }
}
