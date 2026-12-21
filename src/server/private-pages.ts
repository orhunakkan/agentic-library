import { hasPrivateSlugPrefix } from '../shared/content/book-slug.ts'
import { withHeaders } from './security-headers.ts'

const PRIVATE_PATH =
  /^\/(login|login-code|logout|account|passkeys|api|oauth|confirm-email|forgot-password|reset-password|signup)(\/|$)/
const BOOK_PATH = /^\/(?:read|offline)\/([^/]+)/
const TOKEN_PATH = /^\/(confirm-email|forgot-password|reset-password|signup)\/?$/
const SESSION_COOKIE = /(^|;\s*)(__Host-session|session)=/
/** Paths that hold no one's data, so they stay cacheable under a private prefix and with a session cookie. */
const PUBLIC_PATHS: ReadonlySet<string> = new Set([
  '/api/v1/openapi.json',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/api/mcp',
  '/.well-known/oauth-authorization-server',
  '/.well-known/assetlinks.json',
])

export function privateHeaders(pathname: string, cookie: string | null): Record<string, string> | null {
  if (PUBLIC_PATHS.has(pathname)) return null
  const book = BOOK_PATH.exec(pathname)?.[1]
  const privatePath = PRIVATE_PATH.test(pathname) || (book !== undefined && hasPrivateSlugPrefix(book))
  if (!privatePath && !SESSION_COOKIE.test(cookie ?? '')) return null
  return {
    'cache-control': 'private, no-store',
    ...(TOKEN_PATH.test(pathname) ? { 'referrer-policy': 'strict-origin' } : {}),
  }
}

/**
 * Marks a server-rendered page as following the request's Accept-Language, which picks a signed-out page's language,
 * so a shared cache never serves one reader's language to another. Answers that aren't pages are left as they are.
 */
export function varyByLanguage(response: Response): Response {
  if (!response.headers.get('content-type')?.startsWith('text/html')) return response
  const vary = response.headers.get('vary')
  if (vary?.split(',').some((name) => name.trim().toLowerCase() === 'accept-language')) return response
  return withHeaders(response, { vary: vary ? `${vary}, Accept-Language` : 'Accept-Language' }, true)
}
