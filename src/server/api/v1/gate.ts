import '@tanstack/react-start/server-only'
import type { ApiError, ApiRefusal } from '../../../shared/api/v1.ts'
import { noStoreJson, retryAfterHeader } from '../../auth.ts'
import { getConfig } from '../../config.ts'
import { type Pacer, takePace } from '../../pace.ts'
import { type Gate, signedInEndpoints } from '../../signed-in.ts'

/** Every public API read: a token of read scope or more, or the session cookie, and no body. */
const reads = signedInEndpoints<ApiError>({ via: 'api', scope: 'read', maxBytes: 0 })

/** Every public API write: a token of write scope, or the session cookie from Folio's own pages. */
const writes = signedInEndpoints<ApiError>({ via: 'api', scope: 'write', maxBytes: 0 })

export const { fail } = reads

/** The status each refusal answers with. */
const REFUSAL_STATUS: Record<ApiError, number> = {
  invalid: 400,
  signed_out: 401,
  insufficient_scope: 403,
  not_found: 404,
  conflict: 409,
  duplicate: 409,
  passage_ambiguous: 409,
  quota: 409,
  article_too_large: 413,
  no_article: 422,
  passage_not_found: 422,
  unfetchable: 422,
  limited: 429,
  failed: 500,
  busy: 503,
  unavailable: 503,
}

/** A refusal as a response: `limited` also says in Retry-After when to try again. */
export function refuse(refusal: ApiRefusal): Response {
  const response = noStoreJson(REFUSAL_STATUS[refusal.error], refusal)
  if (refusal.error === 'limited')
    response.headers.set('retry-after', retryAfterHeader(new Date(refusal.retryAt), Date.now()))
  return response
}

/** A refusal, or any other answer with `status`. No answer of the API's has an `error` field but a refusal. */
export const reply = (status: number, answer: object | ApiRefusal): Response =>
  'error' in answer ? refuse(answer) : noStoreJson(status, answer)

/** Counts a request for the reader, as a gate's `before`, or refuses it when they are over `pacer`'s limit. */
const paced =
  (pacer: Pacer) =>
  async ({ session, db }: Pick<Gate, 'session' | 'db'>): Promise<Response | undefined> => {
    const retryAt = await takePace(db, pacer, String(session.userId))
    return retryAt ? refuse({ error: 'limited', retryAt: retryAt.toISOString() }) : undefined
  }

export const paceRead = paced('api-read')
const paceWrite = paced('api-write')

/** What a read's work gets: the gate, and the request's URL for its query. */
export type ReadContext = Pick<Gate, 'session' | 'db'> & { url: URL }

/** Serves one read: signs the caller in, paces them, and answers the work's data as JSON, or its refusal. */
export function apiRead(
  request: Request,
  log: string,
  work: (ctx: ReadContext) => Promise<object | Response>,
): Promise<Response> {
  return reads.post(request, { log, body: 'none', before: paceRead }, async ({ session, db }) => {
    const answer = await work({ session, db, url: new URL(request.url) })
    return answer instanceof Response ? answer : noStoreJson(200, answer)
  })
}

/** A write's body: the most bytes of JSON it may be, and what reads it, or refuses it in its own words; `'none'` for a write that takes none. */
export type WriteSpec<I> = { log: string } & (
  | { body: 'none'; parse?: never }
  | { body: number; parse: (value: unknown) => I | null | Response }
)

/** What a write's work gets: the gate, and the body as its parser read it. */
export type WriteContext<I> = Pick<Gate, 'session' | 'db' | 'via' | 'tokenId'> & { input: I }

/**
 * Serves one write: signs the caller in, counts it against the writes an hour before its body is read, and answers the
 * work's data or its refusal. A body its parser refuses is `400 invalid`, and a larger one `413 invalid`.
 */
export function apiWrite<I = undefined>(
  request: Request,
  { log, body, parse }: WriteSpec<I>,
  work: (ctx: WriteContext<I>) => Promise<object | ApiRefusal | Response>,
): Promise<Response> {
  return writes.post(
    request,
    {
      log,
      before: paceWrite,
      body: body === 'none' ? ('none' as const) : { json: body },
      parse: (value) => (parse ? parse(value) : (undefined as I)),
    },
    async (ctx) => {
      const answer = await work(ctx)
      return answer instanceof Response ? answer : reply(200, answer)
    },
  )
}

/** A path in the app made absolute, so a client outside the browser can open it. */
export const absolute = (href: string): string => `${getConfig().appOrigin}${href}`
