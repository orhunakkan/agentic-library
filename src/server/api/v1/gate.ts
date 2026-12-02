import '@tanstack/react-start/server-only'
import type { ApiError } from '../../../shared/api/v1.ts'
import { NO_STORE, noStoreJson } from '../../auth.ts'
import { getConfig } from '../../config.ts'
import { type Gate, signedInEndpoints } from '../../signed-in.ts'
import { takeApiRead } from '../pacing.ts'

/** Every public API read: a token of read scope or more, or the session cookie, and no body. */
const reads = signedInEndpoints<ApiError>({ via: 'api', scope: 'read', maxBytes: 0 })

export const { fail } = reads

/** Over the pacing limit: 429 limited, saying when to try again in the body and in Retry-After. */
function limited(retryAt: Date): Response {
  const seconds = Math.max(1, Math.ceil((retryAt.getTime() - Date.now()) / 1000))
  return Response.json(
    { error: 'limited', retryAt: retryAt.toISOString() },
    { status: 429, headers: { 'cache-control': NO_STORE, 'retry-after': String(seconds) } },
  )
}

/** Paces a read, as a gate's `before`: counts it for the reader, or refuses it when they are over the limit. */
export function paceRead({ session }: Pick<Gate, 'session'>): Response | undefined {
  const retryAt = takeApiRead(session.userId)
  return retryAt ? limited(retryAt) : undefined
}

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

/** A path in the app made absolute, so a client outside the browser can open it. */
export const absolute = (href: string): string => `${getConfig().appOrigin}${href}`
