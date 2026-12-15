import { QUERY_MAX } from '~/shared/library/bulk'

export { QUERY_MAX }

export function queryOf(text: string): string | undefined {
  return text === '' ? undefined : text.slice(0, QUERY_MAX)
}

export function textForQuery(text: string, q: string | undefined, latest: string | undefined): string {
  if (q !== latest || queryOf(text) === q) return text
  return q ?? ''
}
