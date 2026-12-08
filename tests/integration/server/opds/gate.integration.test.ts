import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb, isDatabaseConfigured } from '~/server/db'
import { opdsRequest } from '~/server/opds/gate'
import { createOpdsKey } from '~/server/opds/keys'
import { hashToken, newOpdsKey } from '~/server/security'
import { it } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db.ts')>()
  return { ...actual, isDatabaseConfigured: vi.fn(actual.isDatabaseConfigured) }
})

afterAll(async () => {
  await closeDb()
})

async function signedIn(): Promise<Request> {
  const user = await testUser(getDb(), 'ada', null)
  const key = newOpdsKey()
  await createOpdsKey(getDb(), { userId: user.id, keyHash: hashToken(key), name: 'Kobo' })
  return new Request(`${getConfig().appOrigin}/opds?page=2`, {
    headers: { authorization: `Basic ${Buffer.from(`ada:${key}`).toString('base64')}` },
  })
}

describe('opdsRequest', () => {
  it('hands the work the key’s owner and the URL, and keeps its answer out of caches', async () => {
    const request = await signedIn()
    const response = await opdsRequest(request, 'test', async ({ owner, url }) =>
      Response.json({ username: owner.username, page: url.searchParams.get('page') }),
    )
    expect(await response.json()).toEqual({ username: 'ada', page: '2' })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('answers 500, saying nothing of the error, when the work throws', async () => {
    const request = await signedIn()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const response = await opdsRequest(request, 'test', async () => {
        throw new Error('secret detail')
      })
      expect(response.status).toBe(500)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(await response.text()).toBe('Something went wrong. Try again in a few minutes.')
    } finally {
      logged.mockRestore()
    }
  })

  it('answers 503 without a database', async () => {
    const request = await signedIn()
    vi.mocked(isDatabaseConfigured).mockReturnValueOnce(false)
    const response = await opdsRequest(request, 'test', async () => new Response('never'))
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })
})
