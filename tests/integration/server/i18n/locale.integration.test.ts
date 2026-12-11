import { afterAll, describe, expect, vi } from 'vitest'
import { handleAccount } from '~/server/account-actions'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { choosableLocales, rootContextFor } from '~/server/i18n/locale'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { getUserLocale, type Role, setUserLocale } from '~/server/users'
import { it, raw } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { testUser } from '../../../support/server/users'

/** The real queries, with `getUserLocale` watched, to show a page never asks for the account's locale apart. */
vi.mock('~/server/users', async (importOriginal) => {
  const users = await importOriginal<typeof import('~/server/users')>()
  return { ...users, getUserLocale: vi.fn(users.getUserLocale) }
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'

afterAll(async () => {
  await closeDb()
})

async function signedIn(role: Role = 'member') {
  const user = await testUser(getDb(), 'reader', PASSWORD_HASH, role)
  const token = newSessionToken()
  await createSession(getDb(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const page = (headers: Record<string, string>) => new Request(`${origin}/`, { headers })

describe('rootContextFor', () => {
  it('shows a signed-out page in the language the browser asks for that has a catalogue, else English', async () => {
    expect(await rootContextFor(page({ 'accept-language': 'en-GB, de;q=0.8' }))).toEqual({
      viewer: null,
      locale: 'en',
    })
    expect((await rootContextFor(page({ 'accept-language': 'ja' }))).locale).toBe('en')
    expect((await rootContextFor(page({}))).locale).toBe('en')
  })

  it("names the signed-in reader, and uses the account's language before the browser's", async () => {
    const { user, cookie } = await signedIn()
    await setUserLocale(getDb(), user.id, 'en')
    expect(await rootContextFor(page({ cookie, 'accept-language': 'ja' }))).toEqual({
      viewer: { username: 'reader', role: 'member' },
      locale: 'en',
    })
  })

  it('ignores a saved language whose catalogue is gone', async () => {
    const { user, cookie } = await signedIn()
    await raw`update users set locale = 'fr' where id = ${user.id}`
    expect((await rootContextFor(page({ cookie }))).locale).toBe('en')
  })

  it('never shows the pseudo-locale to a member who has it saved', async () => {
    const { user, cookie } = await signedIn()
    await raw`update users set locale = 'en-XA' where id = ${user.id}`
    expect((await rootContextFor(page({ cookie }))).locale).toBe('en')
  })

  it("reads the account's language with the session, in the same query", async () => {
    const { user, cookie } = await signedIn('admin')
    await setUserLocale(getDb(), user.id, 'en-XA')
    expect((await rootContextFor(page({ cookie }))).locale).toBe('en-XA')
    expect(getUserLocale).not.toHaveBeenCalled()
  })

  it('shows the pseudo-locale to an admin who chose it', async () => {
    const { user, cookie } = await signedIn('admin')
    await setUserLocale(getDb(), user.id, 'en-XA')
    expect((await rootContextFor(page({ cookie }))).locale).toBe('en-XA')
  })
})

describe('choosableLocales', () => {
  it('offers the pseudo-locale to admins only, outside the dev server', () => {
    vi.stubEnv('MODE', 'production')
    expect(choosableLocales('admin')).toEqual(['en', 'en-XA'])
    expect(choosableLocales('auditor')).toEqual(['en'])
    expect(choosableLocales('member')).toEqual(['en'])
    expect(choosableLocales(null)).toEqual(['en'])
  })

  it('offers it to everyone on the dev server', () => {
    vi.stubEnv('MODE', 'development')
    expect(choosableLocales('member')).toEqual(['en', 'en-XA'])
    expect(choosableLocales(null)).toEqual(['en', 'en-XA'])
  })
})

describe('users.locale', () => {
  it('holds a language tag or nothing', async () => {
    const user = await testUser(getDb(), 'reader', PASSWORD_HASH)
    expect(await getUserLocale(getDb(), user.id)).toBeNull()
    await setUserLocale(getDb(), user.id, 'en')
    expect(await getUserLocale(getDb(), user.id)).toBe('en')
    await setUserLocale(getDb(), user.id, null)
    expect(await getUserLocale(getDb(), user.id)).toBeNull()
    await expect(raw`update users set locale = 'english!' where id = ${user.id}`).rejects.toThrow(/check/)
  })
})

describe('the account page’s language choice', () => {
  const post = (cookie: string, locale: string) =>
    handleAccount(
      new Request(`${origin}/account`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded', cookie },
        body: new URLSearchParams({ intent: 'language', locale }),
      }),
    )

  it('saves a locale with a catalogue, and goes back to the section', async () => {
    const { user, cookie } = await signedIn()
    const response = await post(cookie, 'en')
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/account?status=language-saved#language')
    expect(await getUserLocale(getDb(), user.id)).toBe('en')
  })

  it("saves nothing for the browser's language", async () => {
    const { user, cookie } = await signedIn()
    await setUserLocale(getDb(), user.id, 'en')
    await post(cookie, '')
    expect(await getUserLocale(getDb(), user.id)).toBeNull()
  })

  it('lets an admin choose the pseudo-locale', async () => {
    const { user, cookie } = await signedIn('admin')
    await post(cookie, 'en-XA')
    expect(await getUserLocale(getDb(), user.id)).toBe('en-XA')
  })

  it('refuses a locale with no catalogue, or one this reader may not choose', async () => {
    const { user, cookie } = await signedIn()
    for (const locale of ['fr', 'en-XA', 'not a tag']) {
      const response = await post(cookie, locale)
      expect(response.headers.get('location')).toBe('/account?error=invalid#language')
    }
    expect(await getUserLocale(getDb(), user.id)).toBeNull()
  })
})
