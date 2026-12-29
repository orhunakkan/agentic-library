import { afterAll, describe, expect, vi } from 'vitest'
import { handleAccount } from '~/server/account-actions'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { choosableLocales, reportHref, rootContextFor } from '~/server/i18n/locale'
import { getUserLocale, type Role, setUserLocale } from '~/server/users'
import { it, raw } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { sessionCookie, testUser } from '../../../support/server/users'

/** The real queries, with `getUserLocale` watched, to show a page never asks for the account's locale apart. */
vi.mock('~/server/users', async (importOriginal) => {
  const users = await importOriginal<typeof import('~/server/users')>()
  return { ...users, getUserLocale: vi.fn(users.getUserLocale) }
})

const origin = getConfig().appOrigin

afterAll(async () => {
  await closeDb()
})

async function signedIn(role: Role = 'member') {
  const user = await testUser(getDb(), 'reader', PASSWORD_HASH, role)
  return { user, cookie: await sessionCookie(getDb(), user.id) }
}

const page = (headers: Record<string, string>) => new Request(`${origin}/`, { headers })

describe('rootContextFor', () => {
  it('shows a signed-out page in the language the browser asks for that has a catalogue, else English', async () => {
    expect(await rootContextFor(page({ 'accept-language': 'en-GB, de;q=0.8' }))).toEqual({
      viewer: null,
      locale: 'en',
      appOrigin: origin,
    })
    expect((await rootContextFor(page({ 'accept-language': 'ja' }))).locale).toBe('en')
    expect((await rootContextFor(page({}))).locale).toBe('en')
  })

  it('omits appOrigin while prerendering the offline shell so localhost is never baked in', async () => {
    vi.stubEnv('TSS_PRERENDERING', 'true')
    try {
      expect((await rootContextFor(page({}))).appOrigin).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('picks Spanish and German from any region of them, and English for a language Folio lacks', async () => {
    expect((await rootContextFor(page({ 'accept-language': 'es-MX,es;q=0.9' }))).locale).toBe('es')
    expect((await rootContextFor(page({ 'accept-language': 'de-AT' }))).locale).toBe('de')
    expect((await rootContextFor(page({ 'accept-language': 'fr-FR, fr;q=0.9' }))).locale).toBe('en')
    expect((await rootContextFor(page({ 'accept-language': 'fr, de;q=0.5' }))).locale).toBe('de')
  })

  it('keeps an account that chose English in English, whatever the browser asks for', async () => {
    const { user, cookie } = await signedIn()
    await setUserLocale(getDb(), user.id, 'en')
    expect((await rootContextFor(page({ cookie, 'accept-language': 'de-DE,de' }))).locale).toBe('en')
  })

  it("names the signed-in reader, and uses the account's language before the browser's", async () => {
    const { user, cookie } = await signedIn()
    await setUserLocale(getDb(), user.id, 'en')
    expect(await rootContextFor(page({ cookie, 'accept-language': 'ja' }))).toEqual({
      viewer: { username: 'reader', role: 'member' },
      locale: 'en',
      appOrigin: origin,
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
    expect(choosableLocales('admin')).toEqual(['en', 'de', 'en-XA', 'es'])
    expect(choosableLocales('auditor')).toEqual(['en', 'de', 'es'])
    expect(choosableLocales('member')).toEqual(['en', 'de', 'es'])
    expect(choosableLocales(null)).toEqual(['en', 'de', 'es'])
  })

  it('offers it to everyone on the dev server', () => {
    vi.stubEnv('MODE', 'development')
    expect(choosableLocales('member')).toEqual(['en', 'de', 'en-XA', 'es'])
    expect(choosableLocales(null)).toEqual(['en', 'de', 'en-XA', 'es'])
  })
})

describe('reportHref', () => {
  it('opens a translation issue on a repository on GitHub', () => {
    expect(reportHref('https://github.com/example/folio', { kind: 'email', value: 'owner@example.org' })).toBe(
      'https://github.com/example/folio/issues/new?template=translation.yml',
    )
    expect(reportHref('https://github.com/example/folio/tree/main/', null)).toBe(
      'https://github.com/example/folio/issues/new?template=translation.yml',
    )
    for (const sourceUrl of ['https://github.com/example/folio.git', 'https://www.github.com/example/folio'])
      expect(reportHref(sourceUrl, null)).toBe('https://github.com/example/folio/issues/new?template=translation.yml')
  })

  it('writes to the site’s contact when the code isn’t on GitHub', () => {
    expect(reportHref('https://git.example.org/folio', { kind: 'email', value: 'owner@example.org' })).toBe(
      'mailto:owner@example.org',
    )
    expect(reportHref(null, { kind: 'url', value: 'https://example.org/contact' })).toBe('https://example.org/contact')
    expect(reportHref('https://github.com/', { kind: 'url', value: 'https://example.org/contact' })).toBe(
      'https://example.org/contact',
    )
  })

  it('gives no link with neither', () => {
    expect(reportHref(null, null)).toBeNull()
    expect(reportHref('https://git.example.org/folio', null)).toBeNull()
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

  it('lets anyone choose Spanish or German', async () => {
    const { user, cookie } = await signedIn()
    await post(cookie, 'de')
    expect(await getUserLocale(getDb(), user.id)).toBe('de')
    await post(cookie, 'es')
    expect(await getUserLocale(getDb(), user.id)).toBe('es')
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
