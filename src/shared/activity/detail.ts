import { isObject } from '../lib/json-shape.ts'

/**
 * An event's detail as the Activity page shows it: each key with its value as text, a nested value as JSON. Detail is
 * redacted when it is written (`recordEvent` never stores a secret), so nothing here needs hiding.
 */
export function detailPairs(detail: unknown): [string, string][] {
  if (!isObject(detail)) return []
  return Object.entries(detail).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)])
}
