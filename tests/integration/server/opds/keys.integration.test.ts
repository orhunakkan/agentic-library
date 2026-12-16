import { createHash } from 'node:crypto'
import { afterAll, describe, expect } from 'vitest'
import { endedDetail, endUserAccess } from '~/server/access-tokens/store'
import { deleteAccount } from '~/server/admin/store'
import { closeDb, getDb } from '~/server/db'
import {
  createOpdsKey,
  findOpdsKey,
  findSyncKey,
  listOpdsKeys,
  MAX_OPDS_KEYS,
  revokeOpdsKey,
  sweepOpdsKeys,
} from '~/server/opds/keys'
import { hashToken, isWellFormedOpdsKey, newOpdsKey, syncKeyHash } from '~/server/security'
import { OPDS_KEY_IDLE_DAYS } from '~/shared/opds/limits'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const db = () => getDb()

const md5 = (text: string) => createHash('md5').update(text).digest('hex')

async function made(userId: number, name = 'Kobo') {
  const key = newOpdsKey()
  const row = await createOpdsKey(db(), { userId, keyHash: hashToken(key), syncHash: syncKeyHash(md5(key)), name })
  if (row === 'quota') throw new Error('quota')
  return { key, row }
}

const events = (event: string) =>
  raw<{ detail: Record<string, unknown> }[]>`select detail from audit_events where event = ${event} order by id`.then(
    (rows) => rows.map((row) => row.detail),
  )

describe('e-reader keys', () => {
  it('are folio_ek_ and 43 base64url characters, each one new', () => {
    const key = newOpdsKey()
    expect(key).toMatch(/^folio_ek_[A-Za-z0-9_-]{43}$/)
    expect(newOpdsKey()).not.toBe(key)
    expect(isWellFormedOpdsKey(key)).toBe(true)
    expect(isWellFormedOpdsKey(`${key}x`)).toBe(false)
    expect(isWellFormedOpdsKey(key.replace('folio_ek_', 'folio_at_'))).toBe(false)
    expect(isWellFormedOpdsKey(null)).toBe(false)
  })

  it('keep only the SHA-256 of the key, with its name and dates', async () => {
    const ada = await testUser(db(), 'ada', null)
    const { key, row } = await made(ada.id, 'Kobo Libra')
    expect(row).toEqual({
      id: expect.any(String),
      name: 'Kobo Libra',
      createdAt: expect.any(Date),
      lastUsedAt: null,
      sync: true,
    })
    const [stored] = await raw<{ key_hash: Buffer; sync_hash: Buffer }[]>`select key_hash, sync_hash from opds_keys`
    expect(stored?.key_hash).toEqual(hashToken(key))
    expect(stored?.sync_hash).toEqual(hashToken(md5(key)))
    expect(JSON.stringify(await raw`select * from opds_keys`)).not.toContain(key)
  })

  it('stop at five per reader, counting only live ones', async () => {
    const ada = await testUser(db(), 'ada', null)
    const bob = await testUser(db(), 'bob', null)
    for (let i = 0; i < MAX_OPDS_KEYS; i++) await made(ada.id, `Key ${i}`)
    expect(MAX_OPDS_KEYS).toBe(5)
    expect(await createOpdsKey(db(), { userId: ada.id, keyHash: hashToken(newOpdsKey()), name: 'Sixth' })).toBe('quota')
    expect((await made(bob.id)).row.name).toBe('Kobo')
    await raw`
      update opds_keys set created_at = now() - make_interval(days => ${OPDS_KEY_IDLE_DAYS + 1})
      where name = 'Key 0'`
    expect((await made(ada.id, 'Sixth')).row.name).toBe('Sixth')
  })

  it('find their owner by the key, and touch last used at most every 10 minutes', async () => {
    const ada = await testUser(db(), 'ada', null, 'admin')
    const { key, row } = await made(ada.id)
    expect(await findOpdsKey(db(), hashToken(key))).toEqual({
      userId: ada.id,
      username: 'ada',
      role: 'admin',
      keyId: row.id,
    })
    const [first] = await raw<{ last_used_at: Date }[]>`select last_used_at from opds_keys`
    expect(first?.last_used_at).toBeInstanceOf(Date)
    await findOpdsKey(db(), hashToken(key))
    const [second] = await raw<{ last_used_at: Date }[]>`select last_used_at from opds_keys`
    expect(second?.last_used_at).toEqual(first?.last_used_at)
    await raw`update opds_keys set last_used_at = now() - interval '11 minutes'`
    await findOpdsKey(db(), hashToken(key))
    const [third] = await raw<{ fresh: boolean }[]>`
      select last_used_at > now() - interval '1 minute' as fresh from opds_keys`
    expect(third?.fresh).toBe(true)
  })

  it('find nothing for an unknown key, an idle one (deleting it) or a disabled reader’s', async () => {
    const ada = await testUser(db(), 'ada', null)
    expect(await findOpdsKey(db(), hashToken(newOpdsKey()))).toBeNull()
    const idle = await made(ada.id, 'Idle')
    await raw`
      update opds_keys set last_used_at = now() - make_interval(days => ${OPDS_KEY_IDLE_DAYS})
      where id = ${idle.row.id}`
    expect(await findOpdsKey(db(), hashToken(idle.key))).toBeNull()
    expect((await raw`select 1 from opds_keys where id = ${idle.row.id}`).count).toBe(0)
    const live = await made(ada.id, 'Live')
    await raw`update users set disabled_at = now() where id = ${ada.id}`
    expect(await findOpdsKey(db(), hashToken(live.key))).toBeNull()
  })

  it('sign KOReader in by the username and the MD5 of the key, as its sync plugin sends them', async () => {
    const ada = await testUser(db(), 'ada', null)
    const bob = await testUser(db(), 'bob', null)
    const { key, row } = await made(ada.id)
    expect(await findSyncKey(db(), 'ada', md5(key))).toEqual({ userId: ada.id, username: 'ada', keyId: row.id })
    expect(await findSyncKey(db(), 'Ada', md5(key).toUpperCase())).toEqual({
      userId: ada.id,
      username: 'ada',
      keyId: row.id,
    })
    expect(await findSyncKey(db(), 'bob', md5(key))).toBeNull()
    expect(await findSyncKey(db(), 'ada', md5(newOpdsKey()))).toBeNull()
    expect(await findSyncKey(db(), 'ada', key)).toBeNull()
    expect(await findSyncKey(db(), 'ada', 'not hex at all, but 32 chars ok')).toBeNull()
    expect(bob.id).not.toBe(ada.id)
  })

  it('refuse KOReader a key made before sync, which stays good for OPDS and is listed as such', async () => {
    const ada = await testUser(db(), 'ada', null)
    const key = newOpdsKey()
    await raw`insert into opds_keys (user_id, key_hash, name) values (${ada.id}, ${hashToken(key)}, 'Old')`
    expect(await findSyncKey(db(), 'ada', md5(key))).toBeNull()
    expect(await findOpdsKey(db(), hashToken(key))).toMatchObject({ userId: ada.id })
    expect((await listOpdsKeys(db(), ada.id)).map((k) => [k.name, k.sync])).toEqual([['Old', false]])
  })

  it('touch a key KOReader uses, so it isn’t swept, and refuse an idle key or a disabled reader’s', async () => {
    const ada = await testUser(db(), 'ada', null)
    const { key } = await made(ada.id)
    await raw`update opds_keys set last_used_at = now() - interval '11 minutes'`
    await findSyncKey(db(), 'ada', md5(key))
    const [touched] = await raw<{ fresh: boolean }[]>`
      select last_used_at > now() - interval '1 minute' as fresh from opds_keys`
    expect(touched?.fresh).toBe(true)
    await raw`update opds_keys set last_used_at = now() - make_interval(days => ${OPDS_KEY_IDLE_DAYS})`
    expect(await findSyncKey(db(), 'ada', md5(key))).toBeNull()
    expect((await raw`select 1 from opds_keys`).count).toBe(0)
    const live = await made(ada.id)
    await raw`update users set disabled_at = now() where id = ${ada.id}`
    expect(await findSyncKey(db(), 'ada', md5(live.key))).toBeNull()
  })

  it('list the reader’s live keys, newest first, and revoke only their own', async () => {
    const ada = await testUser(db(), 'ada', null)
    const bob = await testUser(db(), 'bob', null)
    const older = await made(ada.id, 'Older')
    await raw`update opds_keys set created_at = now() - interval '1 day' where id = ${older.row.id}`
    const newer = await made(ada.id, 'Newer')
    const idle = await made(ada.id, 'Idle')
    await raw`
      update opds_keys set created_at = now() - make_interval(days => ${OPDS_KEY_IDLE_DAYS + 1})
      where id = ${idle.row.id}`
    const bobs = await made(bob.id, 'Bob’s')
    expect((await listOpdsKeys(db(), ada.id)).map((k) => k.name)).toEqual(['Newer', 'Older'])
    expect(await revokeOpdsKey(db(), ada.id, bobs.row.id)).toBeNull()
    expect(await revokeOpdsKey(db(), ada.id, newer.row.id)).toBe('Newer')
    expect(await revokeOpdsKey(db(), ada.id, newer.row.id)).toBeNull()
    expect(await findOpdsKey(db(), hashToken(newer.key))).toBeNull()
    expect((await listOpdsKeys(db(), bob.id)).map((k) => k.name)).toEqual(['Bob’s'])
  })

  it('are swept after 180 days unused, from last use or, never used, from when they were made', async () => {
    const ada = await testUser(db(), 'ada', null)
    const usedLongAgo = await made(ada.id, 'Used long ago')
    const madeLongAgo = await made(ada.id, 'Made long ago')
    const usedLately = await made(ada.id, 'Used lately')
    await made(ada.id, 'New')
    await raw`
      update opds_keys set created_at = now() - interval '400 days', last_used_at = now() - interval '181 days'
      where id = ${usedLongAgo.row.id}`
    await raw`update opds_keys set created_at = now() - interval '181 days' where id = ${madeLongAgo.row.id}`
    await raw`
      update opds_keys set created_at = now() - interval '400 days', last_used_at = now() - interval '179 days'
      where id = ${usedLately.row.id}`
    await sweepOpdsKeys(db())
    expect((await raw<{ name: string }[]>`select name from opds_keys order by name`).map((k) => k.name)).toEqual([
      'New',
      'Used lately',
    ])
  })

  it('end with the sessions, each recorded, and the count shows in the detail', async () => {
    const ada = await testUser(db(), 'ada', null)
    const bob = await testUser(db(), 'bob', null)
    const kobo = await made(ada.id, 'Kobo')
    const kindle = await made(ada.id, 'Boox')
    await made(bob.id)
    const ended = await endUserAccess(db(), ada.id, { via: 'password change', ip: '198.51.100.9' })
    expect(ended).toEqual({ sessionsEnded: 0, tokensEnded: 0, opdsKeysEnded: 2, appsEnded: 0 })
    expect(endedDetail(ended)).toEqual({ sessionsEnded: 0, opdsKeysEnded: 2 })
    expect(endedDetail({ sessionsEnded: 1, tokensEnded: 0, opdsKeysEnded: 0, appsEnded: 0 })).toEqual({
      sessionsEnded: 1,
    })
    expect(await findOpdsKey(db(), hashToken(kobo.key))).toBeNull()
    expect((await events('opds_key.revoked')).sort((a, b) => String(a.name).localeCompare(String(b.name)))).toEqual([
      { id: kindle.row.id, name: 'Boox', via: 'password change' },
      { id: kobo.row.id, name: 'Kobo', via: 'password change' },
    ])
    expect(await listOpdsKeys(db(), bob.id)).toHaveLength(1)
  })

  it('go with the account', async () => {
    const ada = await testUser(db(), 'ada', null)
    await made(ada.id)
    expect(await deleteAccount(db(), ada.id, { detail: { via: 'account page' } })).toBe('deleted')
    expect((await raw`select 1 from opds_keys`).count).toBe(0)
  })
})
