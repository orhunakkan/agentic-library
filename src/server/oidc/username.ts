import { randomInt } from 'node:crypto'
import { isReservedSignupName } from '../../shared/signup/signup.ts'

const MAX = 32
const MIN = 3
const PAD = 'reader'
const RANDOM_LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** A claim made into the start of a username: lowercase, `[a-z0-9_-]` only, no leading `-` or `_`. Empty if nothing is left. */
function cleaned(claim: string | null): string {
  if (!claim) return ''
  return claim
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/^[-_]+/, '')
    .slice(0, MAX)
}

const padded = (name: string) => (name.length < MIN ? `${name}${PAD}` : name)

const randomTail = () => Array.from({ length: 6 }, () => RANDOM_LETTERS[randomInt(RANDOM_LETTERS.length)]).join('')

/**
 * A username for an account single sign-on makes: from `preferred_username`, else the email's local part, else the
 * name, else `reader`. On a clash it tries `-2` up to `-99`, then `reader-` and 6 random characters. A name signup
 * keeps back, such as `new` (the Users page's own path) or `admin`, counts as a clash.
 */
export async function usernameFromClaims(
  claims: { preferredUsername: string | null; email: string | null; name: string | null },
  isTakenInDb: (username: string) => Promise<boolean>,
): Promise<string> {
  const isTaken = async (name: string) => isReservedSignupName(name) || (await isTakenInDb(name))
  const localPart = claims.email?.split('@')[0] ?? null
  const base = padded([claims.preferredUsername, localPart, claims.name].map(cleaned).find(Boolean) ?? '')
  if (!(await isTaken(base))) return base
  for (let i = 2; i <= 99; i++) {
    const suffix = `-${i}`
    const name = `${base.slice(0, MAX - suffix.length)}${suffix}`
    if (!(await isTaken(name))) return name
  }
  for (;;) {
    const name = `${PAD}-${randomTail()}`
    if (!(await isTaken(name))) return name
  }
}
