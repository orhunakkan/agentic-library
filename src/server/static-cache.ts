import { PYODIDE_LOCK, RUN_CODE_PREFIX } from '../shared/run-code/engines.ts'

/** For a file whose path changes whenever its bytes do, so a browser may keep it a year without asking again. */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const NO_CACHE = new Set(['/sw.js', '/offline.html', '/_shell.html', '/app-files.json'])

export function cacheControlFor(pathname: string): string | null {
  return NO_CACHE.has(pathname) ? 'no-cache' : null
}

export function headersFor(pathname: string): Record<string, string> | null {
  if (!pathname.startsWith(RUN_CODE_PREFIX)) return null
  const headers: Record<string, string> = {
    'access-control-allow-origin': '*',
    'cache-control': IMMUTABLE_CACHE_CONTROL,
    'x-content-type-options': 'nosniff',
  }
  /** Its path names Pyodide's version, but it lists the Python packages Folio serves, which can change without it. */
  if (pathname.endsWith(`/${PYODIDE_LOCK}`)) {
    headers['cache-control'] = 'no-cache'
    headers['content-type'] = 'application/json'
  } else if (pathname.endsWith('.wasm')) headers['content-type'] = 'application/wasm'
  else if (pathname.endsWith('.mjs')) headers['content-type'] = 'text/javascript; charset=utf-8'
  return headers
}
