import '@tanstack/react-start/server-only'
import { DEFAULT_AFTER_SIGN_IN } from '../../shared/lib/safe-next.ts'
import { startSession } from '../account-actions.ts'
import { forbidden, loginWith, requestIp, seeOther } from '../auth.ts'
import { getConfig } from '../config.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { formField, readForm, SIGNED_OUT_FORM_BYTES } from '../json-body.ts'
import { logError } from '../redact.ts'
import { isSameOrigin } from '../security.ts'
import { checkSignInCode, finishSignIn } from '../sign-in.ts'
import { findUserById } from '../users.ts'
import { askForCode, clearCodeCookie, takeWaitingSignIn } from './sign-in-code.ts'

/** Back to the sign-in page, whatever this browser was in the middle of. */
const startAgain = (error: 'expired' | 'unavailable', next = DEFAULT_AFTER_SIGN_IN) =>
  seeOther(loginWith(error, next), { 'set-cookie': clearCodeCookie() })

/**
 * Serves the code page's form: the second step of a sign-in whose password was right. A wrong code asks again, up to
 * the tries the sign-in has; a locked username or address, an account disabled or given another password since, or a sign-in over 5 minutes old
 * starts over at the sign-in page.
 */
export async function handleSignInCode(request: Request): Promise<Response> {
  if (!isSameOrigin(request.headers, getConfig().appOrigin)) return forbidden()
  if (!isDatabaseConfigured()) return startAgain('unavailable')
  const form = await readForm(request, SIGNED_OUT_FORM_BYTES)
  const ip = requestIp(request)
  const db = getDb()
  try {
    const waiting = await takeWaitingSignIn(db, request.headers)
    if (!waiting) return startAgain('expired')
    const { userId, attempt, next, tries, passwordChangedAt } = waiting
    const user = await findUserById(db, userId)
    if (!user || user.disabledAt || user.passwordChangedAt.toISOString() !== passwordChangedAt)
      return startAgain('expired', next)
    const code = form ? formField(form, 'code') : ''
    const check = await checkSignInCode(db, { user, code, passwordAttempt: { id: attempt }, ip })
    if (!check.ok)
      return check.refusal === 'invalid' && tries > 1
        ? await askForCode(db, userId, { ...waiting, tries: tries - 1 }, 'wrong')
        : startAgain('expired', next)
    const cookie = await startSession(db, request, userId)
    await finishSignIn(db, { attempt: check.attempt, userId, ip, via: check.used })
    const response = seeOther(next, { 'set-cookie': cookie })
    response.headers.append('set-cookie', clearCodeCookie())
    return response
  } catch (error) {
    logError('sign-in code', error)
    return startAgain('unavailable')
  }
}
