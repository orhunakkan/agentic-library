import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { handOff } from '~/server/handoffs'
import { askForCode, takeWaitingSignIn } from '~/server/totp/sign-in-code'
import { it } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const WAITING = { attempt: '7', next: '/account', tries: 5, passwordChangedAt: '2026-12-15T09:00:00.000Z' }
const cookieOf = (response: Response) =>
  new Headers({ cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' })

describe('a sign-in waiting for its code', () => {
  it('is taken once, by the browser that holds its cookie', async () => {
    const { id } = await newReader(getDb())
    const asked = await askForCode(getDb(), id, WAITING)
    expect(await takeWaitingSignIn(getDb(), new Headers())).toBeNull()
    expect(await takeWaitingSignIn(getDb(), cookieOf(asked))).toEqual({ userId: id, ...WAITING })
    expect(await takeWaitingSignIn(getDb(), cookieOf(asked))).toBeNull()
  })

  it('keeps only the newest, so signing in again ends the one before', async () => {
    const { id } = await newReader(getDb())
    const first = await askForCode(getDb(), id, WAITING)
    const second = await askForCode(getDb(), id, { ...WAITING, tries: 4 }, 'wrong')
    expect(second.headers.get('location')).toBe('/login-code?error=wrong')
    expect(await takeWaitingSignIn(getDb(), cookieOf(first))).toBeNull()
    expect(await takeWaitingSignIn(getDb(), cookieOf(second))).toMatchObject({ tries: 4 })
  })

  it('is nothing when what was kept isn’t a sign-in', async () => {
    const { id } = await newReader(getDb())
    const name = (await askForCode(getDb(), id, WAITING)).headers.get('set-cookie')?.split('=')[0]
    for (const value of [
      ['a list'],
      { ...WAITING, attempt: 7 },
      { ...WAITING, next: null },
      { ...WAITING, tries: '5' },
      { ...WAITING, passwordChangedAt: 5 },
    ]) {
      const token = await handOff(getDb(), id, 'sign-in-code', value)
      expect(await takeWaitingSignIn(getDb(), new Headers({ cookie: `${name}=${token}` }))).toBeNull()
    }
  })
})
