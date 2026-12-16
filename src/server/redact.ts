const KEY = /sk-ant-[A-Za-z0-9_-]+/g
const OPENAI_KEY = /\bsk-(?!ant-)[A-Za-z0-9_-]{16,}/g
const HEADER = /(xi?-api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi
const BEARER = /(authorization["']?\s*[:=]\s*["']?bearer\s+)[^\s"',}]+/gi
const BASIC = /(authorization["']?\s*[:=]\s*["']?basic\s+)[^\s"',}]+/gi
const TOKEN = /(\btoken=)[^&\s"'#]+/gi
const ACCESS_TOKEN = /folio_at_[A-Za-z0-9_-]+/g
const APP_TOKEN = /folio_o([acr])_[A-Za-z0-9_-]+/g
const OPDS_KEY = /folio_ek_[A-Za-z0-9_-]+/g
const WEBHOOK_SECRET = /whsec_[A-Za-z0-9+/]+=*/g
const GOOGLE_KEY = /\bAIza[A-Za-z0-9_-]{20,}/g
const GITHUB_TOKEN = /\b(github_pat|ghp)_[A-Za-z0-9_]+/g

export function redact(text: string): string {
  return text
    .replace(KEY, 'sk-ant-[redacted]')
    .replace(OPENAI_KEY, 'sk-[redacted]')
    .replace(HEADER, '$1[redacted]')
    .replace(BEARER, '$1[redacted]')
    .replace(BASIC, '$1[redacted]')
    .replace(TOKEN, '$1[redacted]')
    .replace(ACCESS_TOKEN, 'folio_at_[redacted]')
    .replace(APP_TOKEN, 'folio_o$1_[redacted]')
    .replace(OPDS_KEY, 'folio_ek_[redacted]')
    .replace(WEBHOOK_SECRET, 'whsec_[redacted]')
    .replace(GOOGLE_KEY, 'AIza[redacted]')
    .replace(GITHUB_TOKEN, '$1_[redacted]')
}

export function describeError(error: unknown, depth = 0): string {
  if (depth > 4) return '…'
  if (error instanceof Error) {
    const head = error.stack ?? `${error.name}: ${error.message}`
    const cause = error.cause === undefined ? '' : `\ncaused by: ${describeError(error.cause, depth + 1)}`
    return redact(`${head}${cause}`)
  }
  try {
    return redact(typeof error === 'string' ? error : JSON.stringify(error))
  } catch {
    return '[unprintable error]'
  }
}

/** Logs a failure, now through the structured log in `log.ts`; kept here for its many callers. */
export { logError } from './log.ts'
