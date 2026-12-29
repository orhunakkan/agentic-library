import * as fc from 'fast-check'
import { afterAll, describe, expect } from 'vitest'
import { type BookRef, refFor, slugOf } from '~/server/books/ref'
import { closeDb, getDb } from '~/server/db'
import {
  getSettings,
  type ListeningItem,
  listListening,
  listReading,
  type ReadingItem,
  type SettingsItem,
  type SyncItems,
  saveBatch,
} from '~/server/sync/store'
import { finishImport, startImport, storeChapter } from '~/server/user-books'
import { NO_DETAILS } from '~/shared/import/details.ts'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { LEADINGS, MEASURES, READER_FONTS, READER_THEMES } from '~/shared/sync/sync'
import { it } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { newReader } from '../../../support/server/users'
import { assertProperty } from '../../../support/shared/arbitraries'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const CATALOGUE_BOOKS: readonly BookRef[] = [refFor('pride-and-prejudice'), refFor('the-prophet')]
const EPISODES = ['ep_1', 'ep_2'] as const
const DEVICES = ['Safari on iPhone', 'Firefox on Linux', 'Chrome on macOS'] as const
const PLAIN_THEMES = READER_THEMES.filter((theme) => theme !== 'custom')

async function seedPrivateBook(userId: number): Promise<BookRef> {
  const start = await startImport(
    db(),
    userId,
    { title: 'Property Test Notes', author: 'Ada', language: 'en', details: NO_DETAILS, chapterCount: 2 },
    new Date(),
    DEFAULT_LIMITS,
  )
  if (!start.ok) throw new Error('could not start private book import')
  await storeChapter(
    db(),
    userId,
    start.id,
    0,
    { title: 'Opening', pages: ['<p>one</p>', '<p>two</p>'] },
    DEFAULT_LIMITS,
  )
  await storeChapter(db(), userId, start.id, 1, { title: 'Second', pages: ['<p>three</p>'] }, DEFAULT_LIMITS)
  expect(await finishImport(db(), userId, start.id, null)).toBe('ok')
  return privateRef(start.id)
}

interface BatchCall {
  device: string
  items: SyncItems
}

type OpBuilder = (at: number, refs: readonly BookRef[]) => BatchCall

const opBuilderArb: fc.Arbitrary<OpBuilder> = fc.oneof(
  fc
    .record({
      bookIndex: fc.integer({ min: 0, max: 2 }),
      chapterNum: fc.integer({ min: 1, max: 12 }),
      page: fc.integer({ min: 1, max: 25 }),
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ bookIndex, chapterNum, page, device }): OpBuilder =>
        (at, refs) => ({
          device,
          items: {
            reading: [{ ref: refs[bookIndex % refs.length] as BookRef, chapter: `chapter-${chapterNum}`, page, at }],
            listening: [],
            settings: null,
          },
        }),
    ),
  fc
    .record({
      bookIndex: fc.integer({ min: 0, max: 2 }),
      episode: fc.constantFrom(...EPISODES),
      positionMs: fc.option(fc.integer({ min: 0, max: 3_600_000 }), { nil: null }),
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ bookIndex, episode, positionMs, device }): OpBuilder =>
        (at, refs) => ({
          device,
          items: {
            reading: [],
            listening: [{ ref: refs[bookIndex % refs.length] as BookRef, kind: 'episode', episode, positionMs, at }],
            settings: null,
          },
        }),
    ),
  fc
    .record({
      bookIndex: fc.integer({ min: 0, max: 2 }),
      finished: fc.boolean(),
      chapterIndex: fc.integer({ min: 0, max: 10 }),
      page: fc.integer({ min: 1, max: 15 }),
      offset: fc.integer({ min: 0, max: 500 }),
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ bookIndex, finished, chapterIndex, page, offset, device }): OpBuilder =>
        (at, refs) => ({
          device,
          items: {
            reading: [],
            listening: [
              {
                ref: refs[bookIndex % refs.length] as BookRef,
                kind: 'voice',
                place: finished ? null : { chapterIndex, chapter: `chapter-${chapterIndex + 1}`, page, offset },
                at,
              },
            ],
            settings: null,
          },
        }),
    ),
  fc
    .record({
      theme: fc.constantFrom(...PLAIN_THEMES),
      font: fc.constantFrom(...READER_FONTS),
      leading: fc.constantFrom(...LEADINGS),
      measure: fc.constantFrom(...MEASURES),
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ theme, font, leading, measure, device }): OpBuilder =>
        (at) => ({
          device,
          items: {
            reading: [],
            listening: [],
            settings: { values: { theme, font, leading, measure }, at },
          },
        }),
    ),
)

const BASE_TS = Date.UTC(2026, 6, 1, 0, 0, 0)

function listeningKey(
  item: ListeningItem | { ref: BookRef; kind: 'episode'; episode: string } | { ref: BookRef; kind: 'voice' },
): string {
  const book = slugOf(item.ref)
  return item.kind === 'episode' ? `ep:${book}:${item.episode}` : `voice:${book}`
}

function shuffleWithOrder<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, key: keys[index] ?? 0 }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.item)
}

describe('saveBatch Postgres idempotence and convergence properties', () => {
  it('converges reading_places, listening_places and reader_settings to the strictly newest entry per key under arbitrary permutations and duplicate replays', async ({
    sql,
  }) => {
    const user = await newReader(db())
    const privateBook = await seedPrivateBook(user.id)
    const refs: readonly BookRef[] = [...CATALOGUE_BOOKS, privateBook]

    const scenarioArb = fc.array(opBuilderArb, { minLength: 2, maxLength: 14 }).chain((builders) =>
      fc
        .tuple(
          fc.uniqueArray(fc.integer({ min: 1_000, max: 1_000_000 }), {
            minLength: builders.length,
            maxLength: builders.length,
          }),
          fc.array(fc.integer(), { minLength: builders.length, maxLength: builders.length }),
          fc.array(fc.integer({ min: 0, max: builders.length - 1 }), { minLength: 1, maxLength: 8 }),
        )
        .map(([offsets, permKeys, dupIndices]) => ({
          calls: builders.map((build, idx) => build(BASE_TS + (offsets[idx] as number), refs)),
          permKeys,
          dupIndices,
        })),
    )

    await assertProperty(
      fc.asyncProperty(scenarioArb, async ({ calls, permKeys, dupIndices }) => {
        await sql`delete from reading_places where user_id = ${user.id}`
        await sql`delete from listening_places where user_id = ${user.id}`
        await sql`delete from reader_settings where user_id = ${user.id}`

        const permuted = shuffleWithOrder(calls, permKeys)
        const withDuplicates = [...permuted, ...dupIndices.map((idx) => calls[idx] as BatchCall)]

        for (const call of withDuplicates) {
          await saveBatch(db(), user.id, call.device, call.items)
        }

        const expectedReading = new Map<string, { item: ReadingItem; device: string }>()
        const expectedListening = new Map<string, { item: ListeningItem; device: string }>()
        let expectedSettings: { item: SettingsItem; device: string } | null = null

        for (const call of calls) {
          for (const item of call.items.reading) {
            const key = slugOf(item.ref)
            const prev = expectedReading.get(key)
            if (!prev || item.at > prev.item.at) expectedReading.set(key, { item, device: call.device })
          }
          for (const item of call.items.listening) {
            const key = listeningKey(item)
            const prev = expectedListening.get(key)
            if (!prev || item.at > prev.item.at) expectedListening.set(key, { item, device: call.device })
          }
          if (call.items.settings) {
            if (!expectedSettings || call.items.settings.at > expectedSettings.item.at) {
              expectedSettings = { item: call.items.settings, device: call.device }
            }
          }
        }

        const actualReading = await listReading(db(), user.id, 100)
        expect(actualReading).toHaveLength(expectedReading.size)
        for (const row of actualReading) {
          const expected = expectedReading.get(slugOf(row.ref))
          expect(expected).toBeDefined()
          expect(row).toEqual({
            ref: expected?.item.ref,
            chapter: expected?.item.chapter,
            page: expected?.item.page,
            at: new Date(expected?.item.at as number),
            device: expected?.device,
          })
        }

        const actualListening = await listListening(db(), user.id, 100)
        expect(actualListening).toHaveLength(expectedListening.size)
        for (const row of actualListening) {
          const expected = expectedListening.get(listeningKey(row))
          expect(expected).toBeDefined()
          if (expected?.item.kind === 'episode') {
            expect(row).toEqual({
              ref: expected.item.ref,
              kind: 'episode',
              episode: expected.item.episode,
              positionMs: expected.item.positionMs,
              at: new Date(expected.item.at),
              device: expected.device,
            })
          } else if (expected?.item.kind === 'voice') {
            expect(row).toEqual({
              ref: expected.item.ref,
              kind: 'voice',
              chapterIndex: expected.item.place?.chapterIndex ?? null,
              chapter: expected.item.place?.chapter ?? null,
              page: expected.item.place?.page ?? null,
              offset: expected.item.place?.offset ?? null,
              at: new Date(expected.item.at),
              device: expected.device,
            })
          }
        }

        const actualSettings = await getSettings(db(), user.id)
        if (expectedSettings === null) {
          expect(actualSettings).toBeNull()
        } else {
          expect(actualSettings).toEqual({
            settings: expectedSettings.item.values,
            at: new Date(expectedSettings.item.at),
            device: expectedSettings.device,
          })
        }
      }),
      { numRuns: 25 },
    )
  })

  it('keeps the first-arriving write and ignores subsequent equal-timestamp ties across reading, listening and settings', async ({
    sql,
  }) => {
    const user = await newReader(db())
    const ref = CATALOGUE_BOOKS[0] as BookRef

    const tieScenarioArb = fc.record({
      sharedAt: fc.integer({ min: 1_000, max: 1_000_000 }).map((offset) => BASE_TS + offset),
      firstChapter: fc.integer({ min: 1, max: 12 }),
      firstPage: fc.integer({ min: 1, max: 25 }),
      secondChapter: fc.integer({ min: 1, max: 12 }),
      secondPage: fc.integer({ min: 1, max: 25 }),
      firstMs: fc.integer({ min: 0, max: 3_600_000 }),
      secondMs: fc.integer({ min: 0, max: 3_600_000 }),
      firstVoiceOffset: fc.integer({ min: 0, max: 500 }),
      secondVoiceOffset: fc.integer({ min: 0, max: 500 }),
      firstTheme: fc.constantFrom(...PLAIN_THEMES),
      secondTheme: fc.constantFrom(...PLAIN_THEMES),
      firstDevice: fc.constantFrom(...DEVICES),
      secondDevice: fc.constantFrom(...DEVICES),
    })

    await assertProperty(
      fc.asyncProperty(tieScenarioArb, async (scenario) => {
        await sql`delete from reading_places where user_id = ${user.id}`
        await sql`delete from listening_places where user_id = ${user.id}`
        await sql`delete from reader_settings where user_id = ${user.id}`

        const firstBatch: SyncItems = {
          reading: [
            { ref, chapter: `chapter-${scenario.firstChapter}`, page: scenario.firstPage, at: scenario.sharedAt },
          ],
          listening: [
            { ref, kind: 'episode', episode: 'ep_1', positionMs: scenario.firstMs, at: scenario.sharedAt },
            {
              ref,
              kind: 'voice',
              place: {
                chapterIndex: 0,
                chapter: `chapter-${scenario.firstChapter}`,
                page: scenario.firstPage,
                offset: scenario.firstVoiceOffset,
              },
              at: scenario.sharedAt,
            },
          ],
          settings: {
            values: { theme: scenario.firstTheme, font: 'serif', leading: 'normal', measure: 'medium' },
            at: scenario.sharedAt,
          },
        }
        const competingTieBatch: SyncItems = {
          reading: [
            { ref, chapter: `chapter-${scenario.secondChapter}`, page: scenario.secondPage, at: scenario.sharedAt },
          ],
          listening: [
            { ref, kind: 'episode', episode: 'ep_1', positionMs: scenario.secondMs, at: scenario.sharedAt },
            {
              ref,
              kind: 'voice',
              place: {
                chapterIndex: 1,
                chapter: `chapter-${scenario.secondChapter}`,
                page: scenario.secondPage,
                offset: scenario.secondVoiceOffset,
              },
              at: scenario.sharedAt,
            },
          ],
          settings: {
            values: { theme: scenario.secondTheme, font: 'sans', leading: 'wide', measure: 'narrow' },
            at: scenario.sharedAt,
          },
        }

        const expectedReading = [
          {
            ref,
            chapter: `chapter-${scenario.firstChapter}`,
            page: scenario.firstPage,
            at: new Date(scenario.sharedAt),
            device: scenario.firstDevice,
          },
        ]
        const expectedListeningByKey = new Map([
          [
            listeningKey({ ref, kind: 'episode', episode: 'ep_1' }),
            {
              ref,
              kind: 'episode' as const,
              episode: 'ep_1',
              positionMs: scenario.firstMs,
              at: new Date(scenario.sharedAt),
              device: scenario.firstDevice,
            },
          ],
          [
            listeningKey({ ref, kind: 'voice' }),
            {
              ref,
              kind: 'voice' as const,
              chapterIndex: 0,
              chapter: `chapter-${scenario.firstChapter}`,
              page: scenario.firstPage,
              offset: scenario.firstVoiceOffset,
              at: new Date(scenario.sharedAt),
              device: scenario.firstDevice,
            },
          ],
        ])
        const expectedSettings = {
          settings: { theme: scenario.firstTheme, font: 'serif', leading: 'normal', measure: 'medium' },
          at: new Date(scenario.sharedAt),
          device: scenario.firstDevice,
        }

        const assertFirstWon = async () => {
          expect(await listReading(db(), user.id, 10)).toEqual(expectedReading)
          const listeningRows = await listListening(db(), user.id, 10)
          expect(listeningRows).toHaveLength(expectedListeningByKey.size)
          for (const row of listeningRows) {
            expect(row).toEqual(expectedListeningByKey.get(listeningKey(row)))
          }
          expect(await getSettings(db(), user.id)).toEqual(expectedSettings)
        }

        await saveBatch(db(), user.id, scenario.firstDevice, firstBatch)
        await saveBatch(db(), user.id, scenario.secondDevice, competingTieBatch)
        /** Assert immediately after the competing equal-`at` write, before any duplicate replay can mask last-write-wins. */
        await assertFirstWon()

        await saveBatch(db(), user.id, scenario.firstDevice, firstBatch)
        await assertFirstWon()
      }),
      { numRuns: 20 },
    )
  })

  it('keeps whichever write at the maximum timestamp reached saveBatch first across random equal-at interleavings', async ({
    sql,
  }) => {
    const user = await newReader(db())
    const privateBook = await seedPrivateBook(user.id)
    const refs: readonly BookRef[] = [...CATALOGUE_BOOKS, privateBook]

    /** Deliberately small timestamp pool so equal-at collisions occur frequently across devices. */
    const interleavedTieArb = fc
      .array(
        fc.record({
          builder: opBuilderArb,
          slot: fc.integer({ min: 1, max: 3 }),
        }),
        { minLength: 4, maxLength: 16 },
      )
      .map((entries) => entries.map(({ builder, slot }) => builder(BASE_TS + slot * 10_000, refs)))

    await assertProperty(
      fc.asyncProperty(interleavedTieArb, async (calls) => {
        await sql`delete from reading_places where user_id = ${user.id}`
        await sql`delete from listening_places where user_id = ${user.id}`
        await sql`delete from reader_settings where user_id = ${user.id}`

        const expectedReading = new Map<string, { item: ReadingItem; device: string }>()
        const expectedListening = new Map<string, { item: ListeningItem; device: string }>()
        let expectedSettings: { item: SettingsItem; device: string } | null = null

        for (const call of calls) {
          await saveBatch(db(), user.id, call.device, call.items)

          for (const item of call.items.reading) {
            const key = slugOf(item.ref)
            const prev = expectedReading.get(key)
            if (!prev || item.at > prev.item.at) expectedReading.set(key, { item, device: call.device })
          }
          for (const item of call.items.listening) {
            const key = listeningKey(item)
            const prev = expectedListening.get(key)
            if (!prev || item.at > prev.item.at) expectedListening.set(key, { item, device: call.device })
          }
          if (call.items.settings) {
            if (!expectedSettings || call.items.settings.at > expectedSettings.item.at) {
              expectedSettings = { item: call.items.settings, device: call.device }
            }
          }
        }

        const actualReading = await listReading(db(), user.id, 100)
        expect(actualReading).toHaveLength(expectedReading.size)
        for (const row of actualReading) {
          const expected = expectedReading.get(slugOf(row.ref))
          expect(row).toEqual({
            ref: expected?.item.ref,
            chapter: expected?.item.chapter,
            page: expected?.item.page,
            at: new Date(expected?.item.at as number),
            device: expected?.device,
          })
        }

        const actualListening = await listListening(db(), user.id, 100)
        expect(actualListening).toHaveLength(expectedListening.size)
        for (const row of actualListening) {
          const expected = expectedListening.get(listeningKey(row))
          if (expected?.item.kind === 'episode') {
            expect(row).toEqual({
              ref: expected.item.ref,
              kind: 'episode',
              episode: expected.item.episode,
              positionMs: expected.item.positionMs,
              at: new Date(expected.item.at),
              device: expected.device,
            })
          } else if (expected?.item.kind === 'voice') {
            expect(row).toEqual({
              ref: expected.item.ref,
              kind: 'voice',
              chapterIndex: expected.item.place?.chapterIndex ?? null,
              chapter: expected.item.place?.chapter ?? null,
              page: expected.item.place?.page ?? null,
              offset: expected.item.place?.offset ?? null,
              at: new Date(expected.item.at),
              device: expected.device,
            })
          }
        }

        const actualSettings = await getSettings(db(), user.id)
        if (expectedSettings === null) {
          expect(actualSettings).toBeNull()
        } else {
          expect(actualSettings).toEqual({
            settings: expectedSettings.item.values,
            at: new Date(expectedSettings.item.at),
            device: expectedSettings.device,
          })
        }
      }),
      { numRuns: 20 },
    )
  })
})
