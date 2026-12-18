import { msg } from '@lingui/core/macro'
import { afterAll, describe, expect } from 'vitest'
import { handleEpubDownload } from '~/server/book-files/download'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleOpen } from '~/server/highlights/open'
import { pageText } from '~/server/i18n/text-answer'
import { type Role, setUserLocale } from '~/server/users'
import { it } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'
import { sessionCookie, testUser } from '../../../support/server/users'
import { untranslatedWords } from '../../../support/shared/i18n-words'

const origin = getConfig().appOrigin

afterAll(async () => {
  await closeDb()
})

/** A reader of `role` with the pseudo-locale saved, and their session's cookie. */
async function savedPseudo(role: Role) {
  const user = await testUser(getDb(), 'reader', PASSWORD_HASH, role)
  await setUserLocale(getDb(), user.id, 'en-XA')
  return { user, cookie: await sessionCookie(getDb(), user.id) }
}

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

describe('the answers behind download links', () => {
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
