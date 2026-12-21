import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, type Db } from '~/server/db'
import { serverOverview } from '~/server/system/overview'
import { STORAGE_PARTS } from '~/shared/system/overview'
import { readyAudiobook, readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { PASSWORD_HASH } from '../../../support/server/user-rows'

const config = getConfig() as { audiobooksDir: string | null }
const audioRoot = mkdtempSync(join(tmpdir(), 'overview-audio-'))

beforeEach(() => {
  config.audiobooksDir = null
})
afterAll(async () => {
  config.audiobooksDir = null
  rmSync(audioRoot, { recursive: true, force: true })
  await closeDb()
})

async function account(username: string, role = 'member', { disabled = false, daysOld = 0 } = {}): Promise<number> {
  const [user] = await raw<{ id: string }[]>`
    insert into users (username, password_hash, role, created_at, disabled_at)
    values (${username}, ${PASSWORD_HASH}, ${role}, now() - make_interval(days => ${daysOld}),
      ${disabled ? new Date() : null})
    returning id`
  return Number(user?.id)
}

let sessions = 0
async function seenAgo(userId: number, hours: number): Promise<void> {
  await raw`
    insert into sessions (token_hash, user_id, expires_at, last_seen_at)
    values (${Buffer.from(`session-${++sessions}`)}, ${userId}, now() + interval '30 days',
      now() - make_interval(hours => ${hours}))`
}

/** A database whose queries that contain `marker` throw, and the rest go to the test database. */
function failingOn(marker: string): Db {
  const fake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (strings.join('?').includes(marker)) return Promise.reject(new Error(`no ${marker} today`))
    return raw(strings, ...(values as never[]))
  }
  return fake as unknown as Db
}

describe('serverOverview', () => {
  it('counts the site’s accounts by role, the disabled, the new and those seen lately', async () => {
    const admin = await account('admin-one', 'admin', { daysOld: 400 })
    await account('auditor-one', 'auditor', { daysOld: 40 })
    const member = await account('member-one', 'member', { daysOld: 3 })
    const away = await account('member-two', 'member', { disabled: true, daysOld: 60 })
    await seenAgo(admin, 1)
    await seenAgo(admin, 2)
    await seenAgo(member, 3 * 24)
    await seenAgo(away, 8 * 24)

    const { readers } = await serverOverview(raw)

    expect(readers).toEqual({
      accounts: 4,
      admins: 1,
      auditors: 1,
      disabled: 1,
      newIn30Days: 1,
      activeIn24Hours: 1,
      activeIn7Days: 2,
    })
  })

  it('counts ready books, audiobooks, articles and notes across every reader, but no upload in progress', async () => {
    const one = await account('reader-one')
    const two = await account('reader-two')
    await readyEbook(raw, one)
    await readyEbook(raw, two, { title: 'Second' })
    await readyEbook(raw, two, { uploading: true })
    await readyEbook(raw, one, { articleUrl: 'https://example.com/a' })
    await readyAudiobook(raw, two)
    await raw`insert into notes (user_id) values (${one}), (${two}), (${two})`

    const { library } = await serverOverview(raw)

    expect(library).toEqual({ books: 2, audiobooks: 1, articles: 1, notes: 3 })
  })

  it('splits the database’s size by kind, the parts adding up to the whole', async () => {
    const one = await account('reader-one')
    await readyEbook(raw, one)

    const databaseSize = async () => {
      const [{ size } = { size: '0' }] = await raw<
        { size: string }[]
      >`select pg_database_size(current_database()) as size`
      return Number(size)
    }
    /** Postgres's own upkeep can change the size at any time, so it is read before and after, until it held still. */
    const { storage } = await vi.waitFor(
      async () => {
        const before = await databaseSize()
        const overview = await serverOverview(raw)
        expect(await databaseSize()).toBe(before)
        expect(overview.storage?.database).toBe(before)
        return overview
      },
      { timeout: 10_000 },
    )
    if (!storage) throw new Error('storage wasn’t counted')
    expect(Object.keys(storage.parts).sort()).toEqual([...STORAGE_PARTS].sort())
    for (const part of STORAGE_PARTS) expect(storage.parts[part]).toBeGreaterThanOrEqual(0)
    expect(STORAGE_PARTS.reduce((sum, part) => sum + storage.parts[part], 0)).toBe(storage.database)
    expect(storage?.parts.text).toBeGreaterThan(0)
    expect(storage?.parts.activity).toBeGreaterThan(0)
  })

  it('says the backups aren’t set up when BACKUP_STATUS_DIR isn’t', async () => {
    expect((await serverOverview(raw)).backups).toEqual({ state: 'off', lastSuccessAt: null, lastRestoreCheckAt: null })
  })

  it('leaves the audiobooks out of storage when they are off', async () => {
    const { storage } = await serverOverview(raw)
    expect(storage?.audio).toBeNull()
  })

  it('gives the audiobooks’ bytes and the free space on their disk when they are on', async () => {
    config.audiobooksDir = audioRoot
    const one = await account('reader-one')
    await readyAudiobook(raw, one)
    await readyAudiobook(raw, one)
    await raw`update user_books set audio_bytes = 2500 where format = 'audio'`

    const { storage } = await serverOverview(raw)

    expect(storage?.audio?.bytes).toBe(5000)
    expect(storage?.audio?.free).toBeGreaterThan(0)
  })

  it.each([
    ['readers', 'from users'],
    ['library', 'from user_books'],
    ['storage', 'pg_database_size'],
    ['requests', 'from request_hours'],
  ] as const)('answers %s as null, logged, when its count fails, and shows the rest', async (group, marker) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const overview = await serverOverview(failingOn(marker))
      expect(overview[group]).toBeNull()
      for (const other of ['readers', 'library', 'storage', 'requests'] as const)
        if (other !== group) expect(overview[other]).not.toBeNull()
      expect(logged.mock.calls.map((call) => String(call[0])).join('\n')).toContain(`no ${marker} today`)
    } finally {
      logged.mockRestore()
    }
  })
})
