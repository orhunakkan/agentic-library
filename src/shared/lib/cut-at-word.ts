const ELLIPSIS = '…'

/** `text` in at most `max` characters: whole when it fits, otherwise cut at a word and ended with an ellipsis. */
export function cutAtWord(text: string, max: number): string {
  const chars = [...text]
  if (chars.length <= max) return text
  let head = chars.slice(0, max - 1).join('')
  if (!/\s/u.test(chars[max - 1] ?? '')) {
    const lastSpace = head.search(/\s\S*$/u)
    if (lastSpace > 0) head = head.slice(0, lastSpace)
  }
  return `${head.replace(/[\s\p{P}]+$/u, '')}${ELLIPSIS}`
}
