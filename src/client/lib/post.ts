/** What a change sent to a JSON endpoint came to: its value, or the problem that stopped it. */
export type ChangeResult<T, P extends string> = { ok: true; value: T } | { ok: false; problem: P }

/**
 * The problems `readAnswer` knows, for the features that read their answers with it. `invalid` is a request the
 * server will never take, such as a page the book no longer has, so sending it again is no use.
 */
export type AnswerProblem = 'quota-book' | 'quota-user' | 'stale' | 'signed_out' | 'not_found' | 'invalid' | 'failed'

export function post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
}

/** The response's JSON body, `{}` when it has none or it isn't JSON. */
export function jsonBody(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => ({})) as Promise<Record<string, unknown>>
}

type PostAnswer =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; data: Record<string, unknown> }

/**
 * Posts a body of `type` and reads its JSON answer, `{}` when there is none; null when the request never arrived, or
 * `signal` gave up on it.
 */
export async function postBody(
  url: string,
  body: BodyInit,
  type: string,
  signal?: AbortSignal,
): Promise<PostAnswer | null> {
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', headers: { 'content-type': type }, body, signal })
  } catch {
    return null
  }
  const data = await jsonBody(response)
  return response.ok ? { ok: true, data } : { ok: false, status: response.status, data }
}

const fail = (problem: AnswerProblem) => ({ ok: false, problem }) as const

/** The refusals `readAnswer` answers as the server named them. */
const PASSED_ON = ['stale', 'signed_out', 'not_found', 'invalid'] as const

export async function readAnswer<T>(response: Response, pick: (body: Record<string, unknown>) => T | undefined) {
  const body = await jsonBody(response)
  if (response.ok) {
    const value = pick(body)
    return value === undefined ? fail('failed') : ({ ok: true, value } as const)
  }
  if (body.error === 'quota') return fail(body.scope === 'user' ? 'quota-user' : 'quota-book')
  return fail(PASSED_ON.find((code) => code === body.error) ?? 'failed')
}

/**
 * Posts a change and reads its answer as `readAnswer` does, for the features whose changes never go stale: a `stale`
 * refusal, or a request that never arrived, is `failed`. `pick` also gets the status, which tells a new row (201) from
 * one already there.
 */
export async function postChange<T>(
  path: string,
  body: unknown,
  pick: (body: Record<string, unknown>, status: number) => T | undefined,
): Promise<ChangeResult<T, Exclude<AnswerProblem, 'stale'>>> {
  try {
    const response = await post(path, body)
    const result = await readAnswer(response, (b) => pick(b, response.status))
    if (result.ok) return result
    return { ok: false, problem: result.problem === 'stale' ? 'failed' : result.problem }
  } catch {
    return { ok: false, problem: 'failed' }
  }
}

/**
 * Reads the answer to a change whose refusals are a feature's own `codes`: the value `pick` finds in a success, or
 * the code refused with. A success without the value, or any other refusal, is `failed`.
 */
export async function readChange<T, P extends string>(
  response: Response,
  pick: (body: Record<string, unknown>) => T | undefined,
  codes: readonly P[],
): Promise<ChangeResult<T, P | 'failed'>> {
  const body = await jsonBody(response)
  if (response.ok) {
    const value = pick(body)
    return value === undefined ? { ok: false, problem: 'failed' } : { ok: true, value }
  }
  return { ok: false, problem: codes.find((code) => code === body.error) ?? 'failed' }
}

/** Posts a change and reads its answer as `readChange` does; a request that never arrived, or was given up, is `failed`. */
export async function sendChange<T, P extends string>(
  path: string,
  body: unknown,
  pick: (body: Record<string, unknown>) => T | undefined,
  codes: readonly P[],
  signal?: AbortSignal,
): Promise<ChangeResult<T, P | 'failed'>> {
  try {
    return await readChange(await post(path, body, signal), pick, codes)
  } catch {
    return { ok: false, problem: 'failed' }
  }
}
