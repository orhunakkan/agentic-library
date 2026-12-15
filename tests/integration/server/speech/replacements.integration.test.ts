import { afterAll, describe, expect, vi } from 'vitest'

const served = vi.hoisted(() => ({ request: new Request('http://localhost/') }))
vi.mock('@tanstack/react-start/server', () => ({ getRequest: () => served.request }))

import { handleAccountExport } from '~/server/account-data/handler'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { loadSpeechChapterData } from '~/server/read-aloud'
import { handleReplacementForm, speechReplacementsState } from '~/server/speech/replacement-actions'
import { addReplacement, deleteReplacement, listReplacements } from '~/server/speech/replacements'
import { MAX_REPLACEMENTS } from '~/shared/read-aloud/replacements'
import { it, raw } from '../../../support/server/db-test'
import { signedInReader } from '../../../support/server/users'

const db = () => getDb()
const origin = getConfig().appOrigin
const NGUYEN = { phrase: 'Nguyen', say: 'win' }

afterAll(async () => {
  await closeDb()
})

const reader = async () => {
  const { user, cookie } = await signedInReader(db())
  return { userId: user.id, cookie }
}

async function added(userId: number, input = NGUYEN) {
  const result = await addReplacement(db(), userId, input)
  if (typeof result === 'string') throw new Error(result)
  return result
}

const phrases = async (userId: number) => (await listReplacements(db(), userId)).map((row) => row.phrase)

describe('the pronunciation list', () => {
  it('keeps each reader’s own, in alphabetical order whatever the case', async () => {
    const ada = await reader()
    const bob = await reader()
    expect(await added(ada.userId)).toMatchObject({ ...NGUYEN, id: expect.any(String), createdAt: expect.any(Date) })
    await added(ada.userId, { phrase: 'ahem', say: '' })
    await added(ada.userId, { phrase: 'Bach', say: 'bahk' })
    await added(bob.userId, { phrase: 'nguyen', say: 'noo-yen' })
    expect(await phrases(ada.userId)).toEqual(['ahem', 'Bach', 'Nguyen'])
    expect(await listReplacements(db(), bob.userId)).toMatchObject([{ phrase: 'nguyen', say: 'noo-yen' }])
  })

  it('refuses a phrase already there, ignoring case, and keeps the first', async () => {
    const { userId } = await reader()
    await added(userId)
    expect(await addReplacement(db(), userId, { phrase: 'NGUYEN', say: 'other' })).toBe('exists')
    expect(await listReplacements(db(), userId)).toMatchObject([NGUYEN])
  })

  it('stops at 200, two sent at once included, until one is deleted', async () => {
    const { userId } = await reader()
    await raw`
      insert into speech_replacements (user_id, phrase, say)
      select ${userId}, 'word ' || n, 'x' from generate_series(1, ${MAX_REPLACEMENTS - 1}) n`
    const both = await Promise.all([
      addReplacement(db(), userId, { phrase: 'one more', say: '' }),
      addReplacement(db(), userId, { phrase: 'and another', say: '' }),
    ])
    expect(both.filter((result) => result === 'quota')).toHaveLength(1)
    expect(await phrases(userId)).toHaveLength(MAX_REPLACEMENTS)
    const [first] = await listReplacements(db(), userId)
    expect(await deleteReplacement(db(), userId, first?.id ?? '')).toBe(true)
    expect(await addReplacement(db(), userId, NGUYEN)).toMatchObject(NGUYEN)
  })

  it('deletes the reader’s own only, and nothing for an id that is none', async () => {
    const ada = await reader()
    const bob = await reader()
    const { id } = await added(ada.userId)
    expect(await deleteReplacement(db(), bob.userId, id)).toBe(false)
    expect(await deleteReplacement(db(), ada.userId, 'not-an-id')).toBe(false)
    expect(await phrases(ada.userId)).toEqual(['Nguyen'])
    expect(await deleteReplacement(db(), ada.userId, id)).toBe(true)
    expect(await deleteReplacement(db(), ada.userId, id)).toBe(false)
    expect(await phrases(ada.userId)).toEqual([])
  })

  it('goes with a chapter to read aloud, as the words alone, for a signed-in reader only', async () => {
    const { userId, cookie } = await reader()
    await added(userId)
    served.request = new Request(`${origin}/`, { headers: { cookie } })
    expect((await loadSpeechChapterData('pride-and-prejudice', 0)).replacements).toEqual([NGUYEN])
    served.request = new Request(`${origin}/`)
    expect(await loadSpeechChapterData('pride-and-prejudice', 0)).not.toHaveProperty('replacements')
  })

  it('is in the account’s data download', async () => {
    const { userId, cookie } = await reader()
    await added(userId)
    const response = await handleAccountExport(new Request(`${origin}/account/export`, { headers: { cookie } }))
    expect(response.status).toBe(200)
    const data: unknown = await response.json()
    expect(data).toMatchObject({ speechReplacements: [{ ...NGUYEN, createdAt: expect.any(String) }] })
  })
})

describe('the Pronunciation page’s form', () => {
  const PATH = '/account/pronunciation'
  const post = async (cookie: string | null, fields: Record<string, string>, from = origin) => {
    const response = await handleReplacementForm(
      new Request(`${origin}${PATH}`, {
        method: 'POST',
        headers: {
          origin: from,
          'content-type': 'application/x-www-form-urlencoded',
          ...(cookie ? { cookie } : {}),
        },
        body: new URLSearchParams(fields),
      }),
    )
    return [response.status, response.headers.get('location')]
  }

  it('adds a word and deletes it, back to the page each time', async () => {
    const { userId, cookie } = await reader()
    expect(await post(cookie, { intent: 'add', phrase: ' Nguyen ', say: 'win' })).toEqual([303, `${PATH}?status=added`])
    const [row] = await listReplacements(db(), userId)
    expect(row).toMatchObject(NGUYEN)
    expect(await post(cookie, { intent: 'delete', id: row?.id ?? '' })).toEqual([303, `${PATH}?status=deleted`])
    expect(await listReplacements(db(), userId)).toEqual([])
  })

  it('says why it added or deleted nothing', async () => {
    const { userId, cookie } = await reader()
    await added(userId)
    expect(await post(cookie, { intent: 'add', phrase: 'nguyen', say: '' })).toEqual([303, `${PATH}?error=exists`])
    for (const fields of [
      { intent: 'add', phrase: ' ', say: 'x' },
      { intent: 'add', phrase: 'x'.repeat(101), say: '' },
      { intent: 'other', phrase: 'a', say: '' },
    ])
      expect(await post(cookie, fields), JSON.stringify(fields)).toEqual([303, `${PATH}?error=invalid`])
    for (const id of ['6f1c0000-0000-4000-8000-000000000000', 'no-id'])
      expect(await post(cookie, { intent: 'delete', id })).toEqual([303, `${PATH}?error=missing`])
    expect(await post(cookie, { intent: 'delete' })).toEqual([303, `${PATH}?error=missing`])
    await raw`
      insert into speech_replacements (user_id, phrase, say)
      select ${userId}, 'word ' || n, 'x' from generate_series(2, ${MAX_REPLACEMENTS}) n`
    expect(await post(cookie, { intent: 'add', phrase: 'more', say: '' })).toEqual([303, `${PATH}?error=quota`])
  })

  it('can’t delete another reader’s word', async () => {
    const ada = await reader()
    const bob = await reader()
    const { id } = await added(ada.userId)
    expect(await post(bob.cookie, { intent: 'delete', id })).toEqual([303, `${PATH}?error=missing`])
    expect(await phrases(ada.userId)).toEqual(['Nguyen'])
  })

  it('sends a signed-out reader to sign in, and refuses a form from another site', async () => {
    const { userId, cookie } = await reader()
    expect(await post(null, { intent: 'add', ...NGUYEN })).toEqual([303, '/login?next=%2Faccount%2Fpronunciation'])
    expect((await post(cookie, { intent: 'add', ...NGUYEN }, 'https://elsewhere.example'))[0]).toBe(403)
    expect(await phrases(userId)).toEqual([])
  })

  it('is filled from the reader’s list, without its dates, and from none when signed out', async () => {
    const { userId, cookie } = await reader()
    const { id } = await added(userId)
    const read = (headers: Record<string, string>) =>
      speechReplacementsState(new Request(`${origin}${PATH}`, { headers }))
    expect(await read({ cookie })).toEqual([{ id, ...NGUYEN }])
    expect(await read({})).toBeNull()
  })
})
