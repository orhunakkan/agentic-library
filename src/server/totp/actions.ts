import '@tanstack/react-start/server-only'
import { SITE_NAME } from '../../shared/lib/site.ts'
import { requestIp, seeOther } from '../auth.ts'
import { recheckPassword, recheckPasswordAndCode } from '../current-password.ts'
import type { Pool } from '../db.ts'
import { formField } from '../json-body.ts'
import type { SessionUser } from '../sessions.ts'
import { signedInForm } from '../signed-in.ts'
import { findUserById } from '../users.ts'
import { type QrPath, qrPath } from './qr.ts'
import { beginSetup, confirmSetup, renewRecoveryCodes, turnOff, twoStepOn } from './store.ts'
import { base32Decode, base32Encode, otpauthUri } from './totp.ts'

/**
 * What a form on the two-step page shows in its own answer, the only place it can be read: the app's secret while
 * setting it up, or the recovery codes. Neither is kept readable, put in an address or sent to a later request.
 */
export type TwoStepShown =
  | { step: 'setup'; secret: string; qr: QrPath; wrong: boolean }
  | { step: 'codes'; codes: string[]; renewed: boolean }

type TwoStepError = 'two-step-current' | 'two-step-code' | 'two-step-locked' | 'two-step-expired'

const SECTION = '/account#two-step'
const refused = (error: TwoStepError) => seeOther(`/account?error=${error}#two-step`)

function setupShown(session: SessionUser, secret: string, bytes: Uint8Array, wrong: boolean): TwoStepShown {
  return { step: 'setup', secret, qr: qrPath(otpauthUri(bytes, session.username, SITE_NAME)), wrong }
}

/**
 * Starts a setup, once the reader gives their password. An account with none never types one to sign in. While it is
 * on already the password isn't checked: a right one would only clear the failures that wrong codes count as.
 */
async function start(
  db: Pool,
  session: SessionUser,
  password: string,
  ip: string | null,
): Promise<Response | TwoStepShown> {
  if (!(await findUserById(db, session.userId))?.passwordHash) return seeOther('/account?error=invalid')
  if (await twoStepOn(db, session.userId)) return seeOther(SECTION)
  const check = await recheckPassword(db, session, password, ip, 'two-step')
  if (check !== 'ok') return refused(check === 'locked' ? 'two-step-locked' : 'two-step-current')
  const secret = await beginSetup(db, session.userId)
  return secret ? setupShown(session, base32Encode(secret), secret, false) : seeOther(SECTION)
}

async function confirm(
  db: Pool,
  session: SessionUser,
  { secret, code }: { secret: string; code: string },
  ip: string | null,
): Promise<Response | TwoStepShown> {
  const codes = await confirmSetup(db, session.userId, { secret, code, ip })
  if (Array.isArray(codes)) return { step: 'codes', codes, renewed: false }
  const bytes = codes === 'wrong' ? base32Decode(secret) : null
  if (bytes) return setupShown(session, secret, bytes, true)
  return (await twoStepOn(db, session.userId)) ? seeOther(SECTION) : refused('two-step-expired')
}

/**
 * The two-step page's forms, plain posts so they work without JavaScript. Turning it on takes the password and then
 * the app's first code; new recovery codes and turning it off take the password and a code, counted as one sign-in
 * attempt. Answers where to go, or what the page shows.
 */
export function handleTwoStep(request: Request): Promise<Response | TwoStepShown> {
  return signedInForm<TwoStepShown>(request, { log: 'two-step', next: '/account' }, async ({ session, db, form }) => {
    const ip = requestIp(request)
    const intent = formField(form, 'intent')
    const password = formField(form, 'current')
    const code = formField(form, 'code')
    if (intent === 'start') return start(db, session, password, ip)
    if (intent === 'confirm') return confirm(db, session, { secret: formField(form, 'secret'), code }, ip)
    if (intent !== 'renew' && intent !== 'turn-off') return seeOther('/account?error=invalid')

    const check = await recheckPasswordAndCode(db, session, { password, code }, ip, 'two-step')
    if (check === 'locked') return refused('two-step-locked')
    if (check === 'wrong') return refused('two-step-current')
    if (check === 'wrong code') return refused('two-step-code')
    if (intent === 'renew') {
      const codes = await renewRecoveryCodes(db, session.userId, ip)
      return codes ? { step: 'codes', codes, renewed: true } : seeOther(SECTION)
    }
    await db.begin((tx) => turnOff(tx, session.userId, { ip, detail: { via: 'account' } }))
    return seeOther('/account?status=two-step-off#two-step')
  })
}
