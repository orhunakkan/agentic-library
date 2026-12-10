/**
 * The security headers Folio sends itself, so a copy run without a reverse proxy (the Docker image, say) gets them too.
 * `src/start.ts` adds them to what the app answers, and `scripts/serve.ts` to every response, static files included.
 */

/**
 * Browser features Folio never uses, turned off for the page and anything it frames. The microphone isn't listed:
 * asking by voice (`ask-voice/recognition.ts`) uses the browser's speech recognition, which needs it. Features Folio
 * does use (fullscreen, Web Share, the clipboard, passkeys, the Translator API) keep their default, this origin only.
 */
const DENIED_FEATURES = [
  'accelerometer',
  'browsing-topics',
  'camera',
  'display-capture',
  'geolocation',
  'gyroscope',
  'hid',
  'idle-detection',
  'magnetometer',
  'midi',
  'payment',
  'screen-wake-lock',
  'serial',
  'usb',
  'xr-spatial-tracking',
]

const PERMISSIONS_POLICY = [...DENIED_FEATURES.map((feature) => `${feature}=()`), 'microphone=(self)'].join(', ')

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
