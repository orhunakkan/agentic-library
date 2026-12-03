/**
 * A stand-in for Readwise's public API (https://readwise.io/api_deets): the token check and the highlight create call.
 * A key's ending picks how it answers, and every batch of highlights it takes is recorded.
 */
export const STUB_READWISE_KEYS = {
  rejected: 'rejected',
  down: 'downdown',
  busy: 'busybusy',
} as const

/** A token of 40 letters and digits, which the stub accepts unless it ends with one of `STUB_READWISE_KEYS`. */
export const readwiseKey = (ending = '', id = '') => `rwtestvalid${id}`.padEnd(40 - ending.length, 'k') + ending

/** A batch of highlights the stub took, and the token it came with. */
export interface StubReadwiseBatch {
  key: string
  highlights: Record<string, unknown>[]
}

const recorded: StubReadwiseBatch[] = []

export const stubReadwiseBatches = (): readonly StubReadwiseBatch[] => recorded
export const resetReadwiseStub = () => {
  recorded.length = 0
}

const tokenOf = (request: Request) => /^Token (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''

/** Readwise's limits on a highlight's fields, so a payload that breaks one fails the test that sends it. */
const MAX_LENGTHS: Record<string, number> = {
  text: 8191,
  title: 511,
  author: 1024,
  source_url: 2047,
  source_type: 64,
  note: 8191,
  highlight_url: 4095,
}

function highlightProblem(highlight: unknown): string | null {
  if (typeof highlight !== 'object' || highlight === null) return 'not an object'
  const fields = highlight as Record<string, unknown>
  if (typeof fields.text !== 'string' || !fields.text) return 'text'
  for (const [field, max] of Object.entries(MAX_LENGTHS)) {
    const value = fields[field]
    if (value !== undefined && (typeof value !== 'string' || value.length > max)) return field
  }
  return null
}

async function createHighlights(request: Request, key: string): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { highlights?: unknown } | null
  const highlights = body?.highlights
  if (!Array.isArray(highlights) || highlights.length === 0)
    return Response.json({ error: 'stub: no highlights' }, { status: 400 })
  const problem = highlights.map(highlightProblem).find((p) => p !== null)
  if (problem) return Response.json({ error: `stub: bad ${problem}` }, { status: 400 })
  recorded.push({ key, highlights: highlights as Record<string, unknown>[] })
  return Response.json([{ id: 1, title: 'stub', modified_highlights: highlights.map((_, i) => i + 1) }])
}

export async function readwiseStub(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname
  const key = tokenOf(request)
  if (!key.startsWith('rwtestvalid') || key.endsWith(STUB_READWISE_KEYS.rejected))
    return Response.json({ detail: 'Invalid token.' }, { status: 401 })
  if (key.endsWith(STUB_READWISE_KEYS.down)) return new Response('upstream down', { status: 502 })
  if (path.endsWith('/api/v2/auth/') && request.method === 'GET') return new Response(null, { status: 204 })
  if (path.endsWith('/api/v2/highlights/') && request.method === 'POST') {
    if (key.endsWith(STUB_READWISE_KEYS.busy))
      return Response.json({ detail: 'Request was throttled.' }, { status: 429, headers: { 'retry-after': '120' } })
    return createHighlights(request, key)
  }
  return new Response('not found', { status: 404 })
}

/** The stub, called the way `fetch` is. */
export const readwiseStubFetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
  readwiseStub(new Request(String(input), init))) as typeof fetch
