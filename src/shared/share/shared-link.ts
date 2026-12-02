/** The fields a share sheet fills, as the manifest's `share_target` names them. Any of them may be missing. */
export interface SharedFields {
  title?: string | undefined
  text?: string | undefined
  url?: string | undefined
}

/** The longest share field looked at. Anything past it is cut off first. */
export const MAX_SHARED_FIELD = 2000

const LINK = /https?:\/\/[^\s<>]+/i
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', "'", '"', '»', '”'])
const OPENER: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

const count = (text: string, char: string) => text.split(char).length - 1

/** Drops trailing punctuation, and closing brackets with no partner inside the address, so "(see …/x)" gives "…/x". */
function trimTrailing(run: string): string {
  let end = run.length
  while (end > 0) {
    const last = run.charAt(end - 1)
    if (!TRAILING.has(last)) break
    const opener = OPENER[last]
    const head = run.slice(0, end)
    if (opener && count(head, opener) >= count(head, last)) break
    end -= 1
  }
  return run.slice(0, end)
}

function linkIn(field: string): string | null {
  const run = LINK.exec(field)?.[0]
  if (!run) return null
  const link = trimTrailing(run)
  return /^https?:\/\/./i.test(link) ? link : null
}

function webAddress(field: string): string | null {
  const value = field.trim()
  if (!URL.canParse(value)) return null
  const { protocol } = new URL(value)
  return protocol === 'http:' || protocol === 'https:' ? value : null
}

/**
 * The web address in what another app shared, or null. Chrome fills `url`, but many apps leave it empty and put the
 * address in `text`, after a title or on a line of its own, and some put it in `title`. Only the scheme is checked
 * here: `parseArticleUrl` checks the rest when the article is saved, with its own messages.
 */
export function sharedLink({ title, text, url }: SharedFields): string | null {
  const cut = (field: string | undefined) => (field ?? '').slice(0, MAX_SHARED_FIELD)
  return webAddress(cut(url)) ?? linkIn(cut(text)) ?? linkIn(cut(title))
}
