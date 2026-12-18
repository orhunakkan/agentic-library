const SPECIAL: Record<string, string> = { ı: 'i', İ: 'i', ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l' }

export function foldText(value: string): string {
  return value
    .replace(/[ıİßæœøđł]/g, (ch) => SPECIAL[ch] ?? ch)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Text as the library's full-text search splits it, for both the index and the query: folded, with anything but
 * letters and digits as a space. Postgres's parser would otherwise keep a host, an email address, a path or a decimal
 * as one word, and drop text that looks like a tag, which the query, split on letters and digits, could never match.
 */
export function searchText(value: string): string {
  return foldText(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function matchesQuery(query: string, fields: readonly string[]): boolean {
  const words = foldText(query).split(' ').filter(Boolean)
  if (words.length === 0) return true
  const haystack = fields.map(foldText).join(' \u0000 ')
  return words.every((word) => haystack.includes(word))
}

/**
 * The query string's text for `value`. The router reads `?q=1984` as the number 1984 and `?q=true` as a boolean, so
 * those count as text too.
 */
export function searchParamText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}
