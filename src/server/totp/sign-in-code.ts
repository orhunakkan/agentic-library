import '@tanstack/react-start/server-only'
import { isObject } from '../../shared/lib/json-shape.ts'
import { httpOnlyCookie, readCookie, seeOther } from '../auth.ts'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { HANDOFFS, handOff, takeUpByToken } from '../handoffs.ts'

/**
 * A sign-in between its password and its two-step code: kept in `handoffs` under a random token, which only an
 * httpOnly cookie in the browser that gave the password holds.
 */

const KIND = 'sign-in-code'
/** How many codes may be tried before the reader gives the password again. */
export const CODE_TRIES = 5

export interface WaitingSignIn {
  /** The id of the password's attempt, which stays a failure until the code is right. */
  attempt: string
  next: string
  tries: number
  /** When the password that was right was set: the sign-in ends once the account has another. */
  passwordChangedAt: string
}

const cookieName = () => (getConfig().cookieSecure ? '__Host-sign-in-code' : 'sign-in-code')

export const clearCodeCookie = () => httpOnlyCookie(cookieName(), '', 0)

/** Keeps the sign-in for the code page's next post and sends the browser there. */
export async function askForCode(db: Db, userId: number, waiting: WaitingSignIn, error?: 'wrong'): Promise<Response> {
  const token = await handOff(db, userId, KIND, waiting)
  const cookie = httpOnlyCookie(cookieName(), token, HANDOFFS[KIND].maxAgeMs / 1000)
  return seeOther(error ? `/login-code?error=${error}` : '/login-code', { 'set-cookie': cookie })
}

/** The sign-in this browser is in the middle of, taken so no other request has it too, or null when there is none. */
export async function takeWaitingSignIn(
  db: Db,
  headers: Headers,
): Promise<({ userId: number } & WaitingSignIn) | null> {
  const token = readCookie(headers, cookieName())
  const taken = token ? await takeUpByToken(db, KIND, token) : null
  if (!taken || !isObject(taken.value)) return null
  const { attempt, next, tries, passwordChangedAt } = taken.value
  if (typeof attempt !== 'string' || typeof next !== 'string' || typeof tries !== 'number') return null
  if (typeof passwordChangedAt !== 'string') return null
  return { userId: taken.userId, attempt, next, tries, passwordChangedAt }
}
