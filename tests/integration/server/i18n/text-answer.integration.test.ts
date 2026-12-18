import { msg } from '@lingui/core/macro'
import { afterAll, describe, expect } from 'vitest'
import { handleEpubDownload } from '~/server/book-files/download'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleAnkiExport } from '~/server/flashcards/export'
import { handleExport } from '~/server/highlights/export'
import { handleOpen } from '~/server/highlights/open'
import { pageText } from '~/server/i18n/text-answer'
import { handleQuoteCard } from '~/server/quote-card/handler'
import { type Role, setUserLocale } from '~/server/users'
import { loadMessages, pageI18n } from '~/shared/i18n/catalogs'
import { it } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { sessionCookie, testUser } from '../../../support/server/users'
import { untranslatedWords } from '../../../support/shared/i18n-words'

const origin = getConfig().appOrigin

afterAll(async () => {
  await closeDb()
})

/** A reader of `role` with `locale` saved, and their session's cookie. */
async function savedLocale(role: Role, locale: string) {
  const user = await testUser(getDb(), 'reader', PASSWORD_HASH, role)
  await setUserLocale(getDb(), user.id, locale)
  return { user, cookie: await sessionCookie(getDb(), user.id) }
}

const savedPseudo = (role: Role) => savedLocale(role, 'en-XA')

const request = (path: string, headers: Record<string, string> = {}) => new Request(`${origin}${path}`, { headers })

describe('pageText', () => {
  it('answers in English, saying so, for a request with no account', async () => {
    const answer = await pageText(request('/x', { 'accept-language': 'ja' }), null, 404, msg`Not found`)
    expect(answer.status).toBe(404)
    expect(answer.headers.get('content-language')).toBe('en')
    expect(answer.headers.get('cache-control')).toBe('private, no-store')
    expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(await answer.text()).toBe('Not found')
  })

  it('answers in the language an admin saved, and leaves a member who saved it in English', async () => {
    const admin = await pageText(request('/x'), { locale: 'en-XA', role: 'admin' }, 500, msg`Not found`)
    expect(admin.headers.get('content-language')).toBe('en-XA')
    expect(untranslatedWords([await admin.text()])).toEqual([])
    const member = await pageText(request('/x'), { locale: 'en-XA', role: 'member' }, 500, msg`Not found`)
    expect(await member.text()).toBe('Not found')
  })
})

describe('a reader with no language saved', () => {
  it('gets the answer in the browser’s language, and one who saved Spanish gets Spanish', async () => {
    await Promise.all([loadMessages('de'), loadMessages('es')])
    const german = await pageText(request('/x', { 'accept-language': 'de-DE,de' }), null, 404, msg`Not found`)
    expect(german.headers.get('content-language')).toBe('de')
    expect(await german.text()).toBe(pageI18n({ locale: 'de' })._(msg`Not found`))
    const { cookie } = await savedLocale('member', 'es')
    const spanish = await handleOpen(
      request('/account/highlights/x', { cookie, 'accept-language': 'de' }),
      '7a1c0000-0000-4000-8000-00000000dead',
    )
    expect(spanish.headers.get('content-language')).toBe('es')
    const text = await spanish.text()
    expect(text).toBe(pageI18n({ locale: 'es' })._(msg`Not found`))
    expect(text).not.toBe('Not found')
  })
})

describe('the answers behind download links', () => {
  it('answer a malformed link in the reader’s saved language too', async () => {
    await loadMessages('es')
    const { cookie } = await savedLocale('member', 'es')
    const spanish = pageI18n({ locale: 'es' })._(msg`Not found`)
    for (const answer of [
      await handleOpen(request('/account/highlights/x', { cookie, 'accept-language': 'en' }), 'not-an-id'),
      await handleEpubDownload(request('/account/books/x/epub', { cookie }), 'not-an-id'),
      await handleQuoteCard(request('/account/highlights/image/x', { cookie }), 'not-an-id'),
      await handleExport(request('/account/highlights/x.md', { cookie }), 'Not A Slug!'),
      await handleAnkiExport(request('/account/flashcards/x.txt', { cookie }), 'Not A Slug!'),
    ]) {
      expect(answer.status).toBe(404)
      expect(await answer.text()).toBe(spanish)
    }
  })

  it('say Not found in the signed-in admin’s saved language', async () => {
    const { cookie } = await savedPseudo('admin')
    const answer = await handleOpen(
      request('/account/highlights/x', { cookie }),
      '7a1c0000-0000-4000-8000-00000000dead',
    )
    expect(answer.status).toBe(404)
    expect(answer.headers.get('content-language')).toBe('en-XA')
    expect(untranslatedWords([await answer.text()])).toEqual([])
  })

  it('stay English for anyone else', async () => {
    const { cookie } = await savedPseudo('member')
    const answer = await handleEpubDownload(
      request('/account/books/x/epub', { cookie }),
      '7a1c0000-0000-4000-8000-00000000dead',
    )
    expect(answer.status).toBe(404)
    expect(answer.headers.get('content-language')).toBe('en')
    expect(await answer.text()).toBe('Not found')
  })
})
