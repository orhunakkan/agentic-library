import '@tanstack/react-start/server-only'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { twoStepState } from './store.ts'

/** Two-step sign-in as the account page shows it: since when it is on, or null while it is off. */
export interface TwoStepView {
  since: string | null
  recoveryCodesLeft: number
}

/**
 * What the account page's two-step section shows, or null when there is none: an account with no password never types
 * one to sign in, and a server without a KEK can't keep the app's secret.
 */
export async function twoStepView(db: Db, userId: number, hasPassword: boolean): Promise<TwoStepView | null> {
  if (!hasPassword || !getConfig().kek) return null
  const state = await twoStepState(db, userId)
  return { since: state?.since.toISOString() ?? null, recoveryCodesLeft: state?.recoveryCodesLeft ?? 0 }
}
