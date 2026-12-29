import * as fc from 'fast-check'
import { afterAll, describe, expect } from 'vitest'
import type { RecentReading } from '~/client/features/reader/continue-reading'
import type { LocalChanges, LocalListening, LocalState } from '~/client/features/sync/local'
import { merge } from '~/client/features/sync/merge'
import { createOutbox, type Outbox } from '~/client/features/sync/outbox'
import type { SendResult } from '~/client/features/sync/sync-client'
import { type BookRef, slugOf } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import { newPlaceCache, resolvePlace } from '~/server/sync/places'
import { readingPlaces } from '~/server/sync/read'
import {
  getSettings,
  type ListeningItem,
  listListening,
  listReading,
  type ReadingItem,
  type SyncItems,
  saveBatch,
} from '~/server/sync/store'
import { finishImport, loadOutlines, startImport, storeChapter } from '~/server/user-books'
import { chapterPageHref, pageLabel } from '~/shared/content/navigation'
import { fromStored } from '~/shared/content/position'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import {
  itemKey,
  LEADINGS,
  type ListeningPlace,
  MEASURES,
  parseSyncedSettings,
  READ_LIMITS,
  READER_FONTS,
  READER_THEMES,
  type ReadingWrite,
  type SyncBatch,
  type SyncedSettings,
  type SyncState,
} from '~/shared/sync/sync'
import { it } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { newReader } from '../../../support/server/users'
import { assertProperty } from '../../../support/shared/arbitraries'

type Ready = Extract<SyncState, { state: 'ready' }>

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const DEVICE_NAMES = ['Safari on iPhone', 'Firefox on Linux', 'Chrome on macOS'] as const
const PLAIN_THEMES = READER_THEMES.filter((theme) => theme !== 'custom')
const BASE_TS = Date.UTC(2026, 6, 1, 0, 0, 0)
const MAX_DROPS = 3
const MAX_QUIESCE_ROUNDS = 6

interface SeededBook {
  ref: BookRef
  slug: string
  title: string
  chapters: readonly { index: number; slug: string; title: string; pageCount: number }[]
}

async function seedBook(userId: number, title: string): Promise<SeededBook> {
  const start = await startImport(
    db(),
    userId,
    { title, author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 3 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start private book import')
  for (let i = 0; i < 3; i++) {
    await storeChapter(
      db(),
      userId,
      start.id,
      i,
      {
        title: `Chapter ${i + 1}`,
        pages: ['<p>page 1</p>', '<p>page 2</p>', '<p>page 3</p>', '<p>page 4</p>'],
      },
      DEFAULT_LIMITS,
    )
  }
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  const ref = privateRef(start.id)
  const outlines = await loadOutlines(db(), userId, [start.id])
  const outline = outlines.get(start.id)
  if (!outline) throw new Error('missing seeded book outline')
  return {
    ref,
    slug: slugOf(ref),
    title: outline.title,
    chapters: outline.chapters.map((chapter, index) => ({
      index,
      slug: chapter.slug,
      title: chapter.title,
      pageCount: chapter.pageCount,
    })),
  }
}

async function loadServerSync(userId: number): Promise<Ready> {
  const [rows, listeningRows, settingsRow] = await Promise.all([
    listReading(db(), userId, READ_LIMITS.reading),
    listListening(db(), userId, READ_LIMITS.listening),
    getSettings(db(), userId),
  ])
  const reading = await readingPlaces(db(), userId, rows)
  const listening: ListeningPlace[] = listeningRows.map((row) => {
    const common = { book: slugOf(row.ref), at: row.at.getTime(), device: row.device }
    if (row.kind === 'episode') {
      return { ...common, kind: 'episode', episode: row.episode, positionMs: row.positionMs }
    }
    if (row.chapterIndex === null || row.page === null || row.offset === null) {
      return { ...common, kind: 'voice', chapter: 0, position: null, offset: 0 }
    }
    return {
      ...common,
      kind: 'voice',
      chapter: row.chapterIndex,
      position: fromStored(row.chapter, row.page),
      offset: row.offset,
    }
  })
  const parsedSettings = settingsRow && parseSyncedSettings(settingsRow.settings)
  return {
    state: 'ready',
    reading,
    listening,
    settings:
      settingsRow && parsedSettings
        ? { values: parsedSettings, at: settingsRow.at.getTime(), device: settingsRow.device }
        : null,
  }
}

async function batchToSyncItems(userId: number, batch: SyncBatch): Promise<SyncItems> {
  const cache = newPlaceCache()
  const reading: ReadingItem[] = []
  for (const item of batch.reading ?? []) {
    const place = await resolvePlace(db(), userId, item.book, item.position, cache)
    if (place) reading.push({ ref: place.ref, chapter: place.chapter, page: place.page, at: item.at })
  }
  const listening: ListeningItem[] = []
  for (const item of batch.listening ?? []) {
    if (item.kind !== 'voice') continue
    if (item.position === null) continue
    const place = await resolvePlace(db(), userId, item.book, item.position, cache)
    if (place) {
      listening.push({
        ref: place.ref,
        kind: 'voice',
        place: {
          chapterIndex: place.chapterIndex,
          chapter: place.chapter,
          page: place.page,
          offset: item.offset,
        },
        at: item.at,
      })
    }
  }
  return { reading, listening, settings: batch.settings ?? null }
}

function localListeningFromRemote(place: ListeningPlace): LocalListening {
  if (place.kind === 'episode') {
    return { kind: 'episode', book: place.book, episode: place.episode, ms: place.positionMs, at: place.at }
  }
  return {
    kind: 'voice',
    book: place.book,
    saved:
      place.position === null
        ? null
        : { v: 1, chapter: place.chapter, position: place.position, offset: place.offset, at: place.at },
    at: place.at,
  }
}

function applyLocalChanges(local: LocalState, changes: LocalChanges): LocalState {
  const account = changes.account ?? local.account
  const reading = changes.reading ?? local.reading
  let listening = local.listening
  if (changes.listening) {
    const byKey = new Map<string, LocalListening>(
      changes.listening.replace ? [] : local.listening.map((item) => [itemKey(item), item]),
    )
    for (const remoteItem of changes.listening.items) {
      const converted = localListeningFromRemote(remoteItem)
      byKey.set(itemKey(converted), converted)
    }
    listening = [...byKey.values()]
  }
  const settings = changes.settings ?? local.settings
  return { account, reading, listening, settings }
}

interface Packet {
  device: string
  batch: SyncBatch
  resolveSend: (result: SendResult) => void
}

interface SimulatedDevice {
  name: string
  local: LocalState
  outbox: Outbox
  advanceRetryTimer: () => void
  inFlightFlush: Promise<void> | null
}

function createSimulatedDevice(
  name: string,
  username: string,
  enqueuePacket: (packet: Packet) => void,
): SimulatedDevice {
  let clock = 0
  let timers: { id: number; at: number; run: () => void }[] = []
  let nextTimerId = 0

  const outbox = createOutbox({
    send: (batch) =>
      new Promise<SendResult>((resolveSend) => {
        enqueuePacket({ device: name, batch, resolveSend })
      }),
    now: () => clock,
    setTimer: (run, ms) => {
      const id = ++nextTimerId
      timers.push({ id, at: clock + ms, run })
      return id
    },
    clearTimer: (timerId) => {
      timers = timers.filter((timer) => timer.id !== timerId)
    },
    zone: () => 'UTC',
  })
  outbox.enable(username)

  return {
    name,
    local: { account: username, reading: [], listening: [], settings: null },
    outbox,
    inFlightFlush: null,
    advanceRetryTimer: () => {
      const next = timers.sort((a, b) => a.at - b.at)[0]
      if (!next) return
      clock = next.at
      timers = timers.filter((timer) => timer.id !== next.id)
      next.run()
    },
  }
}

const syncedSettingsArb: fc.Arbitrary<SyncedSettings> = fc.record({
  theme: fc.constantFrom(...PLAIN_THEMES),
  font: fc.constantFrom(...READER_FONTS),
  leading: fc.constantFrom(...LEADINGS),
  measure: fc.constantFrom(...MEASURES),
})

type NetworkOp =
  | { kind: 'edit_reading'; deviceIdx: number; bookIdx: number; chapterIdx: number; page: number; slot: number }
  | {
      kind: 'edit_voice'
      deviceIdx: number
      bookIdx: number
      chapterIdx: number
      page: number
      offset: number
      slot: number
    }
  | { kind: 'edit_settings'; deviceIdx: number; values: SyncedSettings; slot: number }
  | { kind: 'flush'; deviceIdx: number }
  | { kind: 'deliver'; queueIdx: number }
  | { kind: 'drop'; queueIdx: number }
  | { kind: 'duplicate'; replayIdx: number }
  | { kind: 'poll'; deviceIdx: number }

const scenarioArb = fc.integer({ min: 2, max: 3 }).chain((deviceCount) => {
  const deviceIdxArb = fc.integer({ min: 0, max: deviceCount - 1 })
  const opArb: fc.Arbitrary<NetworkOp> = fc.oneof(
    {
      weight: 5,
      arbitrary: fc
        .record({
          deviceIdx: deviceIdxArb,
          bookIdx: fc.integer({ min: 0, max: 1 }),
          chapterIdx: fc.integer({ min: 0, max: 2 }),
          page: fc.integer({ min: 1, max: 4 }),
          slot: fc.integer({ min: 1, max: 12 }),
        })
        .map((fields): NetworkOp => ({ kind: 'edit_reading', ...fields })),
    },
    {
      weight: 2,
      arbitrary: fc
        .record({
          deviceIdx: deviceIdxArb,
          bookIdx: fc.integer({ min: 0, max: 1 }),
          chapterIdx: fc.integer({ min: 0, max: 2 }),
          page: fc.integer({ min: 1, max: 4 }),
          offset: fc.integer({ min: 0, max: 200 }),
          slot: fc.integer({ min: 1, max: 12 }),
        })
        .map((fields): NetworkOp => ({ kind: 'edit_voice', ...fields })),
    },
    {
      weight: 2,
      arbitrary: fc
        .record({
          deviceIdx: deviceIdxArb,
          values: syncedSettingsArb,
          slot: fc.integer({ min: 1, max: 12 }),
        })
        .map((fields): NetworkOp => ({ kind: 'edit_settings', ...fields })),
    },
    { weight: 3, arbitrary: deviceIdxArb.map((deviceIdx): NetworkOp => ({ kind: 'flush', deviceIdx })) },
    {
      weight: 3,
      arbitrary: fc.integer({ min: 0, max: 10 }).map((queueIdx): NetworkOp => ({ kind: 'deliver', queueIdx })),
    },
    {
      weight: 2,
      arbitrary: fc.integer({ min: 0, max: 10 }).map((queueIdx): NetworkOp => ({ kind: 'drop', queueIdx })),
    },
    {
      weight: 2,
      arbitrary: fc.integer({ min: 0, max: 10 }).map((replayIdx): NetworkOp => ({ kind: 'duplicate', replayIdx })),
    },
    { weight: 3, arbitrary: deviceIdxArb.map((deviceIdx): NetworkOp => ({ kind: 'poll', deviceIdx })) },
  )
  return fc.record({
    deviceCount: fc.constant(deviceCount),
    ops: fc.array(opArb, { minLength: 6, maxLength: 18 }),
  })
})

async function settleMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

describe('end-to-end multi-device sync convergence (Sync.tla)', () => {
  it('converges all devices and Postgres to the exact highest-timestamp winning place after reordering, duplicates and bounded drops', async ({
    sql,
  }) => {
    const user = await newReader(db())
    const books = [await seedBook(user.id, 'First Novel'), await seedBook(user.id, 'Second Novel')]

    await assertProperty(
      fc.asyncProperty(scenarioArb, async ({ deviceCount, ops }) => {
        await sql`delete from reading_places where user_id = ${user.id}`
        await sql`delete from listening_places where user_id = ${user.id}`
        await sql`delete from reader_settings where user_id = ${user.id}`

        const networkQueue: Packet[] = []
        const replayLog: { device: string; batch: SyncBatch }[] = []
        let dropsUsed = 0

        const devices: SimulatedDevice[] = Array.from({ length: deviceCount }, (_, i) =>
          createSimulatedDevice(DEVICE_NAMES[i] as string, user.username, (packet) => {
            networkQueue.push(packet)
          }),
        )

        const maxReadingAt = new Map<string, number>()
        const maxVoiceAt = new Map<string, number>()
        let maxSettingsAt: number | null = null

        const deliverPacket = async (packet: Packet) => {
          const items = await batchToSyncItems(user.id, packet.batch)
          await saveBatch(db(), user.id, packet.device, items)
          replayLog.push({ device: packet.device, batch: packet.batch })
          packet.resolveSend('ok')
          await settleMicrotasks()
        }

        const pollDevice = async (device: SimulatedDevice) => {
          const remote = await loadServerSync(user.id)
          const merged = merge(device.local, remote, user.username)
          device.local = applyLocalChanges(device.local, merged.write)
          for (const write of merged.push.reading ?? []) device.outbox.add(write)
          for (const write of merged.push.listening ?? []) device.outbox.add(write)
          if (merged.push.settings) device.outbox.add(merged.push.settings)
          return merged
        }

        for (const op of ops) {
          if (op.kind === 'edit_reading') {
            const device = devices[op.deviceIdx] as SimulatedDevice
            const book = books[op.bookIdx] as SeededBook
            const chapter = book.chapters[op.chapterIdx] as SeededBook['chapters'][number]
            const at = BASE_TS + op.slot * 1_000
            const write: ReadingWrite = {
              book: book.slug,
              position: { chapter: chapter.slug, page: op.page },
              at,
            }
            const existing = device.local.reading.find((entry) => entry.bookSlug === book.slug)
            /** Apply local edit when strictly newer than the device's stored place; backwards edits only test outbox guard. */
            if (!existing || at > existing.at) {
              const entry: RecentReading = {
                bookSlug: book.slug,
                bookTitle: book.title,
                chapterTitle: chapter.title,
                href: chapterPageHref(book.slug, chapter.slug, op.page),
                label: pageLabel({ chapterIndex: chapter.index, page: op.page }),
                position: write.position,
                at,
                device: device.name,
              }
              device.local = {
                ...device.local,
                reading: [...device.local.reading.filter((item) => item.bookSlug !== book.slug), entry],
              }
              maxReadingAt.set(book.slug, Math.max(maxReadingAt.get(book.slug) ?? 0, at))
            }
            device.outbox.add(write)
          } else if (op.kind === 'edit_voice') {
            const device = devices[op.deviceIdx] as SimulatedDevice
            const book = books[op.bookIdx] as SeededBook
            const chapter = book.chapters[op.chapterIdx] as SeededBook['chapters'][number]
            const at = BASE_TS + op.slot * 1_000
            const position = { chapter: chapter.slug, page: op.page }
            const existing = device.local.listening.find((entry) => entry.kind === 'voice' && entry.book === book.slug)
            if (!existing || at > existing.at) {
              const nextVoice: LocalListening = {
                kind: 'voice',
                book: book.slug,
                saved: { v: 1, chapter: chapter.index, position, offset: op.offset, at },
                at,
              }
              device.local = {
                ...device.local,
                listening: [
                  ...device.local.listening.filter((entry) => !(entry.kind === 'voice' && entry.book === book.slug)),
                  nextVoice,
                ],
              }
              maxVoiceAt.set(book.slug, Math.max(maxVoiceAt.get(book.slug) ?? 0, at))
            }
            device.outbox.add({ book: book.slug, kind: 'voice', position, offset: op.offset, at })
          } else if (op.kind === 'edit_settings') {
            const device = devices[op.deviceIdx] as SimulatedDevice
            const at = BASE_TS + op.slot * 1_000
            if (!device.local.settings || at > device.local.settings.at) {
              device.local = { ...device.local, settings: { values: op.values, at } }
              maxSettingsAt = Math.max(maxSettingsAt ?? 0, at)
            }
            device.outbox.add({ values: op.values, at })
          } else if (op.kind === 'flush') {
            const device = devices[op.deviceIdx] as SimulatedDevice
            device.inFlightFlush = device.outbox.flush()
            await settleMicrotasks()
          } else if (op.kind === 'deliver' && networkQueue.length > 0) {
            const index = op.queueIdx % networkQueue.length
            const [packet] = networkQueue.splice(index, 1)
            if (packet) await deliverPacket(packet)
          } else if (op.kind === 'drop' && networkQueue.length > 0 && dropsUsed < MAX_DROPS) {
            const index = op.queueIdx % networkQueue.length
            const [packet] = networkQueue.splice(index, 1)
            if (packet) {
              dropsUsed++
              packet.resolveSend('failed')
              await settleMicrotasks()
            }
          } else if (op.kind === 'duplicate' && replayLog.length > 0) {
            const replay = replayLog[op.replayIdx % replayLog.length]
            if (replay) {
              const items = await batchToSyncItems(user.id, replay.batch)
              await saveBatch(db(), user.id, replay.device, items)
            }
          } else if (op.kind === 'poll') {
            await pollDevice(devices[op.deviceIdx] as SimulatedDevice)
          }
        }

        /** Quiescence phase: drain all outboxes, retry timers, in-flight packets and poll every device until settled. */
        for (let round = 0; round < MAX_QUIESCE_ROUNDS; round++) {
          for (const device of devices) {
            device.advanceRetryTimer()
            if (device.outbox.size() > 0) device.inFlightFlush = device.outbox.flush()
          }
          await settleMicrotasks()

          while (networkQueue.length > 0) {
            const packet = networkQueue.pop()
            if (packet) await deliverPacket(packet)
          }

          for (const device of devices) {
            if (device.inFlightFlush) {
              await device.inFlightFlush
              device.inFlightFlush = null
            }
          }

          let anyActivity = false
          for (const device of devices) {
            const merged = await pollDevice(device)
            if (merged.changed.length > 0 || Object.keys(merged.push).length > 0 || device.outbox.size() > 0) {
              anyActivity = true
            }
          }
          if (!anyActivity && networkQueue.length === 0) break
        }

        /** ConvergenceWhenQuiescent: all outboxes and in-flight channel are empty. */
        expect(networkQueue).toEqual([])
        for (const device of devices) {
          expect(device.outbox.size()).toBe(0)
        }

        const serverState = await loadServerSync(user.id)

        /** Postgres holds the exact highest-timestamp winning place for every touched key. */
        expect(serverState.reading).toHaveLength(maxReadingAt.size)
        for (const [slug, expectedAt] of maxReadingAt) {
          const row = serverState.reading.find((place) => place.book === slug)
          expect(row?.at).toBe(expectedAt)
        }
        expect(serverState.listening).toHaveLength(maxVoiceAt.size)
        for (const [slug, expectedAt] of maxVoiceAt) {
          const row = serverState.listening.find((place) => place.kind === 'voice' && place.book === slug)
          expect(row?.at).toBe(expectedAt)
        }
        expect(serverState.settings?.at ?? null).toBe(maxSettingsAt)

        /** Every device agrees with Postgres on every reading place, listening place, and settings. */
        const expectedReadingByBook = new Map(serverState.reading.map((place) => [place.book, place]))
        const expectedVoiceByBook = new Map(
          serverState.listening.filter((place) => place.kind === 'voice').map((place) => [place.book, place]),
        )

        for (const device of devices) {
          expect(device.local.reading).toHaveLength(expectedReadingByBook.size)
          for (const entry of device.local.reading) {
            const serverPlace = expectedReadingByBook.get(entry.bookSlug)
            expect(serverPlace).toBeDefined()
            expect(entry.at).toBe(serverPlace?.at)
            expect(entry.href).toBe(serverPlace?.href)
            expect(entry.position).toEqual(serverPlace?.position)
            expect(entry.device).toBe(serverPlace?.device)
          }

          expect(device.local.listening).toHaveLength(expectedVoiceByBook.size)
          for (const entry of device.local.listening) {
            expect(entry.kind).toBe('voice')
            const serverPlace = expectedVoiceByBook.get(entry.book)
            expect(serverPlace).toBeDefined()
            expect(entry).toEqual(localListeningFromRemote(serverPlace as ListeningPlace))
          }

          if (serverState.settings === null) {
            expect(device.local.settings).toBeNull()
          } else {
            expect(device.local.settings).toEqual({
              values: serverState.settings.values,
              at: serverState.settings.at,
            })
          }

          /** A follow-up poll at quiescence is a strict no-op. */
          const stable = merge(device.local, serverState, user.username)
          expect(stable.changed).toEqual([])
          expect(stable.push).toEqual({})
          expect(stable.write).toEqual({})
        }
      }),
      { numRuns: 20 },
    )
  })
})
