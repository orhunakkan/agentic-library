/**
 * The security headers Folio sends itself, so a copy run without a reverse proxy (the Docker image, say) gets them too.
 * `src/start.ts` adds them to what the app answers, and `scripts/serve.ts` to every response, static files included.
 */

/**
 * Browser features Folio never uses, turned off for the page and anything it frames. Two aren't listed: asking by voice
 * (`ask-voice/recognition.ts`) uses the browser's speech recognition, which needs the microphone, and a conversation
 * with the book keeps the screen on (`ask-voice/wake-lock.ts`). Features Folio does use (fullscreen, Web Share, the
 * clipboard, passkeys, the Translator API) keep their default, this origin only.
 */
const DENIED_FEATURES = [
  'accelerometer',
  'camera',
  'display-capture',
  'geolocation',
  'gyroscope',
  'hid',
  'idle-detection',
  'magnetometer',
  'midi',
  'payment',
  'serial',
  'usb',
  'xr-spatial-tracking',
]

const PERMISSIONS_POLICY = [
  ...DENIED_FEATURES.map((feature) => `${feature}=()`),
  'microphone=(self)',
  'screen-wake-lock=(self)',
].join(', ')

/** The headers every response carries, for the site at `appOrigin`. */
export function securityHeaders(appOrigin: string): Record<string, string> {
  return {
    /** No preload: leaving the browsers' preload list takes months, so that is the operator's own choice. */
    ...(new URL(appOrigin).protocol === 'https:'
      ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' }
      : {}),
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    /** Token pages send the stricter `strict-origin` (`private-pages.ts`), which `withHeaders` keeps. */
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': PERMISSIONS_POLICY,
    'cross-origin-opener-policy': 'same-origin',
  }
}

/**
 * The pages and steps of an app's sign-in. Claude opens it in a popup, and one `same-origin` answer anywhere on the way,
 * a redirect's included, would cut the popup off from the page that opened it, which would take it as closed. The single
 * sign-on callback can't tell where it leads, so this is for everyone who signs in. A page that opens one of these can
 * send it elsewhere, and tell whether the visitor is signed in, as `/login` then leads to a page that cuts it off. It can't
 * read or frame it, and none of them listens for messages.
 */
const POPUP_PATHS: ReadonlySet<string> = new Set([
  '/oauth/authorize',
  '/login',
  '/login-code',
  '/oidc/start',
  '/oidc/callback',
])

/** The `Cross-Origin-Opener-Policy` of an answer at `pathname`. */
export const openerPolicy = (pathname: string): 'unsafe-none' | 'same-origin' =>
  POPUP_PATHS.has(pathname) ? 'unsafe-none' : 'same-origin'

/**
 * The response with `headers` set: each one it doesn't already have, so a page's own stricter value wins, or with
 * `replace`, every one. A response whose headers can't be changed, such as `Response.redirect`'s, is copied first.
 */
export function withHeaders(response: Response, headers: Record<string, string>, replace = false): Response {
  const missing = Object.entries(headers).filter(([name]) => replace || !response.headers.has(name))
  if (missing.length === 0) return response
  const set = (target: Headers) => {
    for (const [name, value] of missing) target.set(name, value)
  }
  try {
    set(response.headers)
    return response
  } catch {
    const copy = new Response(response.body, response)
    set(copy.headers)
    return copy
  }
}

/** Where browsers post the violations a page's policy finds: `src/routes/csp-report.ts`. */
export const CSP_REPORT_PATH = '/csp-report'

/** A fresh nonce for one response's inline scripts: 16 random bytes, in base64. */
export function newNonce(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64')
}

/**
 * The page's Content-Security-Policy. Scripts come from this site, or inline with the response's nonce (TanStack
 * Start's hydration scripts and the boot script carry it), with WebAssembly for Pyodide, Piper, onnxruntime and SQLite,
 * and never eval. Workers, pictures and media may come from blob: URLs the page makes, and pictures and media from
 * data: URLs (read aloud primes its audio element with a silent data: clip when the reader presses play). Pictures
 * may also come from any https: address: word lookups show Open Library's covers, and a repository's Markdown shows
 * pictures from other sites once the reader asks for them.
 * Styles allow inline `style` attributes, which server-rendered React writes. Forms post to this site, and to the
 * single sign-on provider, which the sign-in form's redirects reach. Readers' AI endpoints and the Translator API are
 * reached by the server or the browser itself, never by the page, so nothing beyond this site is fetched.
 * `appRedirects` is for the page that connects an app, whose forms' answers redirect to the app.
 */
export function contentSecurityPolicy({
  nonce,
  oidcIssuer,
  appRedirects = false,
}: {
  nonce: string
  oidcIssuer: string | null
  appRedirects?: boolean
}): string {
  /**
   * With single sign-on, the sign-in form posts to /oidc/start, which redirects to the provider's authorization
   * endpoint, and a provider may redirect on to another (to a federated one, or to an endpoint on another host than
   * its issuer). Chromium checks form-action on each of those redirects, so it allows any https: address, and the
   * issuer's own origin for a local http: one. Scripts stay locked to the nonce, which matters more.
   */
  const issuer = oidcIssuer ? new URL(oidcIssuer) : null
  const formAction = [
    "'self'",
    ...(issuer || appRedirects ? ['https:'] : []),
    ...(issuer && issuer.protocol === 'http:' ? [issuer.origin] : []),
    ...(appRedirects ? ['http://localhost:*', 'http://127.0.0.1:*'] : []),
  ]
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action ${formAction.join(' ')}`,
    "frame-ancestors 'none'",
    `report-uri ${CSP_REPORT_PATH}`,
  ].join('; ')
}

/**
 * The response with the page's policy: enforced in production, and only reported under the dev server, whose own
 * scripts carry no nonce and whose run-code frame takes the page's policy. A violation is reported to CSP_REPORT_PATH
 * either way. A response with a policy of its own, such as the run-code frame's, is left as it is. The policy reports
 * with `report-uri` alone: with `report-to` beside it, Chromium ignores `report-uri` and sends reports late, in
 * batches, through the Reporting API.
 */
export function withPagePolicy(response: Response, policy: string, enforce: boolean): Response {
  if (response.headers.has('content-security-policy')) return response
  const header = enforce ? 'content-security-policy' : 'content-security-policy-report-only'
  return withHeaders(response, { [header]: policy }, true)
}
