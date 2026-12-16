import { describe, expect, it } from 'vitest'
import { startInstance } from '~/start'

type Server = (options: {
  request: Request
  pathname: string
  next: () => Promise<{ response: Response }>
}) => Promise<{ response: Response }>

/** The answer the app's middleware gives at `pathname`, whatever the route answers: here, a redirect. */
async function answerAt(pathname: string): Promise<Headers> {
  const { requestMiddleware = [] } = await startInstance.getOptions()
  /** The third adds the security headers; those before it write the log and the metrics. */
  const middleware = requestMiddleware[2] as unknown as { options: { server: Server } }
  const { response } = await middleware.options.server({
    request: new Request(`http://localhost:3000${pathname}`),
    pathname,
    next: async () => ({ response: new Response(null, { status: 303, headers: { location: '/' } }) }),
  })
  return response.headers
}

describe('the headers the app sends', () => {
  it('leave every step of an app’s sign-in joined to the popup’s opener, and cut off every other page', async () => {
    for (const path of ['/oauth/authorize', '/login', '/login-code', '/oidc/start', '/oidc/callback'])
      expect((await answerAt(path)).get('cross-origin-opener-policy'), path).toBe('unsafe-none')
    for (const path of ['/', '/account', '/oauth/token'])
      expect((await answerAt(path)).get('cross-origin-opener-policy'), path).toBe('same-origin')
  })

  it('let the consent page’s forms reach an app, and no other page’s', async () => {
    const policy = async (path: string) =>
      (await answerAt(path)).get('content-security-policy-report-only')?.match(/form-action [^;]+/)?.[0]
    expect(await policy('/oauth/authorize')).toBe("form-action 'self' https: http://localhost:* http://127.0.0.1:*")
    expect(await policy('/login')).toBe("form-action 'self'")
  })
})
