import { isObject } from '../../shared/lib/json-shape.ts'

/** What Folio reads from the provider's claims, each narrowed from whatever the provider sent. */
export interface OidcClaims {
  subject: string
  email: string | null
  /** True only when the provider said `email_verified: true` beside this address. */
  emailVerified: boolean
  preferredUsername: string | null
  name: string | null
  /** When the reader last signed in at the provider, in seconds since 1970, from the ID token alone. */
  authTime: number | null
  /** The reader's groups, from the claim OIDC_GROUPS_CLAIM names. Empty when it is missing or not a list of strings. */
  groups: string[]
}

const groupList = (value: unknown): string[] =>
  Array.isArray(value) && value.every((group): group is string => typeof group === 'string') ? value : []

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : null

/**
 * The claims of the ID token, filled in from UserInfo where the token has none. The email and whether it is verified
 * come from the same source, so one source's `email_verified` never vouches for the other's address. Null without a
 * usable subject.
 */
export function readClaims(idToken: unknown, userinfo: unknown, groupsClaim = 'groups'): OidcClaims | null {
  const token = isObject(idToken) ? idToken : {}
  const info = isObject(userinfo) ? userinfo : {}
  const subject = text(token.sub, 255)
  if (!subject) return null
  const emailSource = token.email === undefined ? info : token
  const email = text(emailSource.email, 320)
  return {
    subject,
    email,
    emailVerified: email !== null && emailSource.email_verified === true,
    preferredUsername: text(token.preferred_username ?? info.preferred_username, 255),
    name: text(token.name ?? info.name, 255),
    authTime: typeof token.auth_time === 'number' && Number.isSafeInteger(token.auth_time) ? token.auth_time : null,
    groups: groupList(token[groupsClaim] === undefined ? info[groupsClaim] : token[groupsClaim]),
  }
}

/**
 * Whether UserInfo is worth asking: only when the ID token leaves out the email, or the groups while `groupsClaim` is
 * wanted, which it is only while admin or allowed groups are set.
 */
export const needsUserInfo = (idToken: unknown, groupsClaim: string | null): boolean =>
  !isObject(idToken) || idToken.email === undefined || (groupsClaim !== null && idToken[groupsClaim] === undefined)
