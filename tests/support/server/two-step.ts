import type { Pool } from '~/server/db.ts'
import { beginSetup, confirmSetup } from '~/server/totp/store.ts'
import { base32Encode, stepOf, totpAt } from '~/server/totp/totp.ts'

/** An account's two-step sign-in, as the reader holds it: the app, and the codes they saved. */
export interface TwoStepReader {
  /** The code the app shows now, or `steps` codes from now. */
  code: (steps?: number) => string
  recoveryCodes: string[]
}

/** Turns two-step sign-in on for `userId`, two minutes ago, so the app's code for now hasn't been used. */
export async function turnOnTwoStep(db: Pool, userId: number): Promise<TwoStepReader> {
  const secret = await beginSetup(db, userId)
  if (!secret) throw new Error('two-step sign-in is already on')
  const now = new Date(Date.now() - 120_000)
  const recoveryCodes = await confirmSetup(db, userId, {
    secret: base32Encode(secret),
    code: totpAt(secret, stepOf(now)),
    ip: null,
    now,
  })
  if (!Array.isArray(recoveryCodes)) throw new Error(`setup answered ${recoveryCodes}`)
  return { code: (steps = 0) => totpAt(secret, stepOf(new Date()) + steps), recoveryCodes }
}
