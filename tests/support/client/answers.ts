import { vi } from 'vitest'
import { isObject } from '~/shared/lib/json-shape'

/**
 * A refusal as the server sends it: `{ error: <code> }`, with whatever else that code carries, such as a `retryAt` or
 * a `max`. A fake answer typed with a contract's error codes, as in
 * `{ error: 'not_found' } satisfies ErrorAnswer<ArticleErrorCode>`, stops `pnpm typecheck` when the contract renames or
 * drops that code, so a test can't stay green on an answer the server no longer sends.
 */
export type ErrorAnswer<Code extends string> = { error: Code } & Record<string, unknown>

/** A JSON answer with `status`, as the app's endpoints send one. */
export const json = (status: number, body: unknown) => Response.json(body, { status })

/**
 * Stubs the global `fetch` to answer every request with `status` and `body`, sent as it is when it's a string and as
 * JSON otherwise, and returns the stub so a test can read what was asked for.
 */
export function answer(status: number, body: unknown) {
  const fetch = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

/** Stubs the global `fetch` to answer every request with `response`, or to throw it when it's an error. */
export function answering(response: Response | Error) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

/** The first request a `fetch` stub was asked for: its path, its method and its JSON body. */
export function sent(
  fetch: ReturnType<typeof answer | typeof answering>,
): [string | undefined, string | undefined, unknown] {
  const [path, init] = fetch.mock.calls[0] ?? []
  return [path, init?.method, JSON.parse(String(init?.body))]
}

/** A spy on the global `fetch`, as `vi.spyOn(globalThis, 'fetch')` makes one. */
interface FetchSpy {
  mock: { calls: Parameters<typeof fetch>[] }
}

/** Each request a `fetch` spy was asked for, in order: its path, its method and its JSON body. */
export const requestsSent = (fetchSpy: FetchSpy) =>
  fetchSpy.mock.calls.map(([path, init]) => ({
    path: String(path),
    method: init?.method,
    body: JSON.parse(String(init?.body)) as unknown,
  }))

/** The paths and bodies a `fetch` spy was sent, in order; null for a body that isn't a JSON object. */
export const pathsAndBodies = (fetchSpy: FetchSpy) =>
  fetchSpy.mock.calls.map(([input, init]) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    return [String(input), isObject(body) ? body : null]
  })
