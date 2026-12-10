import { gunzipSync } from 'node:zlib'
import { serve } from 'srvx'

/**
 * A stand-in for a Sentry-compatible error tracker, such as a self-hosted GlitchTip: an HTTP server that takes the
 * envelopes Sentry's SDK posts to /api/<project>/envelope/ and keeps each one's text, so a test can read what was sent.
 */
export interface ErrorTrackerStub {
  /** A DSN pointing the SDK at this stub. */
  dsn: string
  /** Every envelope received, as text, ungzipped. */
  envelopes: string[]
  close: () => Promise<void>
}

export async function startErrorTrackerStub(): Promise<ErrorTrackerStub> {
  const envelopes: string[] = []
  const server = serve({
    port: 0,
    hostname: '127.0.0.1',
    silent: true,
    fetch: async (request) => {
      if (request.method !== 'POST' || !/^\/api\/\d+\/envelope\/?$/.test(new URL(request.url).pathname))
        return new Response('not found', { status: 404 })
      const bytes = Buffer.from(await request.arrayBuffer())
      envelopes.push((request.headers.get('content-encoding') === 'gzip' ? gunzipSync(bytes) : bytes).toString('utf8'))
      return Response.json({ id: 'stub' })
    },
  })
  await server.ready()
  const address = new URL(server.url ?? '')
  return {
    dsn: `http://publickey@${address.host}/1`,
    envelopes,
    close: () => server.close(true),
  }
}
