export const DEFAULT_AFTER_SIGN_IN = '/library'

/**
 * The longest address signing in comes back to: the longest is an app's request to connect, whose `state` alone may be
 * 2,000 characters. `oidc_states.next` has the same limit.
 */
export const MAX_NEXT_LENGTH = 4000

export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || next.length === 0 || next.length > MAX_NEXT_LENGTH) return DEFAULT_AFTER_SIGN_IN
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return DEFAULT_AFTER_SIGN_IN
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being rejected.
  if (/[\u0000-\u001f\u007f\\]/.test(next)) return DEFAULT_AFTER_SIGN_IN
  try {
    const base = 'http://same.invalid'
    const url = new URL(next, base)
    const path = `${url.pathname}${url.search}${url.hash}`
    if (url.origin !== base || path.startsWith('//') || path.startsWith('/\\')) return DEFAULT_AFTER_SIGN_IN
    return path
  } catch {
    return DEFAULT_AFTER_SIGN_IN
  }
}
