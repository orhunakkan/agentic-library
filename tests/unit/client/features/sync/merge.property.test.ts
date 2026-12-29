import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { RecentReading } from '~/client/features/reader/continue-reading'
import type { LocalChanges, LocalListening, LocalSettings, LocalState } from '~/client/features/sync/local'
import { merge } from '~/client/features/sync/merge'
import { createOutbox, type OutboxItem } from '~/client/features/sync/outbox'
import {
  itemKey,
  LEADINGS,
  type ListeningPlace,
  type ListeningWrite,
  MEASURES,
  READER_FONTS,
  READER_THEMES,
  type ReadingPlace,
  type ReadingWrite,
  type SettingsPlace,
  type SettingsWrite,
  type SyncBatch,
  type SyncedSettings,
  type SyncState,
} from '~/shared/sync/sync'
import { assertProperty } from '../../../../support/shared/arbitraries'

type Ready = Extract<SyncState, { state: 'ready' }>

const ACCOUNT = 'ada'
const BOOKS = ['pride-and-prejudice', 'the-prophet', 'emma'] as const
const EPISODES = ['ep_1', 'ep_2'] as const
const DEVICES = ['Safari on iPhone', 'Firefox on Linux', 'Chrome on macOS'] as const
const PLAIN_THEMES = READER_THEMES.filter((theme) => theme !== 'custom')

const syncedSettingsArb: fc.Arbitrary<SyncedSettings> = fc.record({
  theme: fc.constantFrom(...PLAIN_THEMES),
  font: fc.constantFrom(...READER_FONTS),
  leading: fc.constantFrom(...LEADINGS),
  measure: fc.constantFrom(...MEASURES),
})

function readingPlaceOf(book: string, chapterNum: number, page: number, at: number, device: string): ReadingPlace {
  const chapter = `chapter-${chapterNum}`
  return {
    book,
    bookTitle: book.toUpperCase(),
    chapterTitle: `Chapter ${chapterNum}`,
    href: `/read/${book}/${chapter}/${page}`,
    label: `Ch. ${chapterNum} · p. ${page}`,
    position: { chapter, page },
    at,
    device,
  }
}

function localListeningFromRemote(place: ListeningPlace): LocalListening {
  if (place.kind === 'episode') {
    return {
      kind: 'episode',
      book: place.book,
      episode: place.episode,
      ms: place.positionMs,
      at: place.at,
    }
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

interface NormalizedState {
  reading: Record<string, RecentReading>
  listening: Record<string, LocalListening>
  settings: LocalSettings | null
}

function normalizeLocal(local: LocalState): NormalizedState {
  const readingEntries = [...local.reading].sort((a, b) => a.bookSlug.localeCompare(b.bookSlug))
  const listeningEntries = [...local.listening].sort((a, b) => itemKey(a).localeCompare(itemKey(b)))
  return {
    reading: Object.fromEntries(readingEntries.map((entry) => [entry.bookSlug, entry])),
    listening: Object.fromEntries(listeningEntries.map((entry) => [itemKey(entry), entry])),
    settings: local.settings,
  }
}

type SyncEvent =
  | { kind: 'reading'; place: ReadingPlace }
  | { kind: 'listening'; place: ListeningPlace }
  | { kind: 'settings'; place: SettingsPlace }

function snapshotOf(event: SyncEvent): Ready {
  return {
    state: 'ready',
    reading: event.kind === 'reading' ? [event.place] : [],
    listening: event.kind === 'listening' ? [event.place] : [],
    settings: event.kind === 'settings' ? event.place : null,
  }
}

const syncEventWithoutAtArb = fc.oneof(
  fc
    .record({
      book: fc.constantFrom(...BOOKS),
      chapterNum: fc.integer({ min: 1, max: 20 }),
      page: fc.integer({ min: 1, max: 30 }),
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ book, chapterNum, page, device }) =>
        (at: number): SyncEvent => ({
          kind: 'reading',
          place: readingPlaceOf(book, chapterNum, page, at, device),
        }),
    ),
  fc
    .record({
      book: fc.constantFrom(...BOOKS),
      episode: fc.constantFrom(...EPISODES),
      positionMs: fc.option(fc.integer({ min: 0, max: 3_600_000 }), { nil: null }),
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ book, episode, positionMs, device }) =>
        (at: number): SyncEvent => ({
          kind: 'listening',
          place: { book, kind: 'episode', episode, positionMs, at, device },
        }),
    ),
  fc
    .record({
      book: fc.constantFrom(...BOOKS),
      finished: fc.boolean(),
      chapter: fc.integer({ min: 0, max: 15 }),
      page: fc.integer({ min: 1, max: 20 }),
      offset: fc.integer({ min: 0, max: 500 }),
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ book, finished, chapter, page, offset, device }) =>
        (at: number): SyncEvent => ({
          kind: 'listening',
          place: finished
            ? { book, kind: 'voice', chapter: 0, position: null, offset: 0, at, device }
            : {
                book,
                kind: 'voice',
                chapter,
                position: { chapter: `chapter-${chapter + 1}`, page },
                offset,
                at,
                device,
              },
        }),
    ),
  fc
    .record({
      values: syncedSettingsArb,
      device: fc.constantFrom(...DEVICES),
    })
    .map(
      ({ values, device }) =>
        (at: number): SyncEvent => ({
          kind: 'settings',
          place: { values, at, device },
        }),
    ),
)

function shuffleByKeys<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((item, index) => ({ item, key: keys[index] ?? 0 }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.item)
}

const distinctEventsArb: fc.Arbitrary<SyncEvent[]> = fc
  .array(syncEventWithoutAtArb, { minLength: 1, maxLength: 16 })
  .chain((builders) =>
    fc
      .uniqueArray(fc.integer({ min: 1000, max: 1_000_000 }), {
        minLength: builders.length,
        maxLength: builders.length,
      })
      .map((timestamps) => builders.map((build, index) => build(timestamps[index] as number))),
  )

function applySequence(initial: LocalState, events: readonly SyncEvent[]): LocalState {
  let state = initial
  for (const event of events) {
    const merged = merge(state, snapshotOf(event), ACCOUNT)
    state = applyLocalChanges(state, merged.write)
  }
  return state
}

function emptyLocal(): LocalState {
  return { account: ACCOUNT, reading: [], listening: [], settings: null }
}

function outboxWriteFromEvent(event: SyncEvent): OutboxItem {
  if (event.kind === 'reading') {
    const write: ReadingWrite = {
      book: event.place.book,
      position: event.place.position,
      at: event.place.at,
    }
    return write
  }
  if (event.kind === 'listening') {
    const write: ListeningWrite =
      event.place.kind === 'episode'
        ? {
            book: event.place.book,
            kind: 'episode',
            episode: event.place.episode,
            positionMs: event.place.positionMs,
            at: event.place.at,
          }
        : {
            book: event.place.book,
            kind: 'voice',
            position: event.place.position,
            offset: event.place.offset,
            at: event.place.at,
          }
    return write
  }
  const write: SettingsWrite = { values: event.place.values, at: event.place.at }
  return write
}

async function flushOutboxItems(items: readonly OutboxItem[]): Promise<Map<string, OutboxItem>> {
  const sent: SyncBatch[] = []
  const outbox = createOutbox({
    send: async (batch) => {
      sent.push(batch)
      return 'ok'
    },
    now: () => 0,
    setTimer: () => 1,
    clearTimer: () => {},
    zone: () => 'UTC',
  })
  outbox.enable(ACCOUNT)
  for (const item of items) outbox.add(item)
  await outbox.flush()
  expect(outbox.size()).toBe(0)

  const collected = new Map<string, OutboxItem>()
  for (const batch of sent) {
    for (const reading of batch.reading ?? []) collected.set(itemKey(reading), reading)
    for (const listening of batch.listening ?? []) collected.set(itemKey(listening), listening)
    if (batch.settings) collected.set(itemKey('settings'), batch.settings)
  }
  return collected
}

describe('client sync merge properties', () => {
  it('is idempotent when the same remote event or batch is applied twice', async () => {
    await assertProperty(
      fc.property(distinctEventsArb, (events) => {
        const afterOnce = applySequence(emptyLocal(), events)
        const afterTwice = applySequence(afterOnce, events)
        expect(normalizeLocal(afterTwice)).toEqual(normalizeLocal(afterOnce))

        for (const event of events) {
          const second = merge(afterOnce, snapshotOf(event), ACCOUNT)
          expect(second.write).toEqual({})
          expect(second.changed).toEqual([])
        }
      }),
    )
  })

  it('converges to the highest-timestamp state under arbitrary permutations and duplicate deliveries', async () => {
    await assertProperty(
      fc.property(
        distinctEventsArb,
        fc.array(fc.integer(), { minLength: 16, maxLength: 16 }),
        fc.array(fc.integer({ min: 0, max: 15 }), { minLength: 1, maxLength: 12 }),
        (events, permKeys, dupIndices) => {
          const permuted = shuffleByKeys(events, permKeys)
          const duplicated = [...permuted, ...dupIndices.map((idx) => events[idx % events.length] as SyncEvent)]
          const reorderedDups = shuffleByKeys(
            duplicated,
            duplicated.map((_, idx) => permKeys[idx % permKeys.length] ?? idx),
          )

          const fromOriginal = normalizeLocal(applySequence(emptyLocal(), events))
          const fromPermuted = normalizeLocal(applySequence(emptyLocal(), permuted))
          const fromDuplicated = normalizeLocal(applySequence(emptyLocal(), reorderedDups))

          expect(fromPermuted).toEqual(fromOriginal)
          expect(fromDuplicated).toEqual(fromOriginal)

          const expectedReadingAt = new Map<string, number>()
          const expectedListeningAt = new Map<string, number>()
          let expectedSettingsAt: number | null = null

          for (const event of events) {
            if (event.kind === 'reading') {
              const prev = expectedReadingAt.get(event.place.book) ?? Number.NEGATIVE_INFINITY
              if (event.place.at > prev) expectedReadingAt.set(event.place.book, event.place.at)
            } else if (event.kind === 'listening') {
              const key = itemKey(event.place)
              const prev = expectedListeningAt.get(key) ?? Number.NEGATIVE_INFINITY
              if (event.place.at > prev) expectedListeningAt.set(key, event.place.at)
            } else if (expectedSettingsAt === null || event.place.at > expectedSettingsAt) {
              expectedSettingsAt = event.place.at
            }
          }

          for (const [book, maxAt] of expectedReadingAt) {
            expect(fromOriginal.reading[book]?.at).toBe(maxAt)
          }
          for (const [key, maxAt] of expectedListeningAt) {
            expect(fromOriginal.listening[key]?.at).toBe(maxAt)
          }
          expect(fromOriginal.settings?.at ?? null).toBe(expectedSettingsAt)
        },
      ),
    )
  })

  it('never regresses a newer local reading, listening or settings place when an older remote write arrives', async () => {
    await assertProperty(
      fc.property(
        distinctEventsArb,
        syncEventWithoutAtArb,
        fc.integer({ min: 1, max: 500 }),
        (events, olderBuilder, delta) => {
          const current = applySequence(emptyLocal(), events)
          const normalizedBefore = normalizeLocal(current)
          const minAt = Math.min(...events.map((event) => event.place.at))
          const olderEvent = olderBuilder(Math.max(1, minAt - delta))
          const merged = merge(current, snapshotOf(olderEvent), ACCOUNT)
          const normalizedAfter = normalizeLocal(applyLocalChanges(current, merged.write))

          for (const [book, beforeEntry] of Object.entries(normalizedBefore.reading)) {
            const afterEntry = normalizedAfter.reading[book]
            expect(afterEntry).toBeDefined()
            expect(afterEntry?.at).toBeGreaterThanOrEqual(beforeEntry.at)
            if (
              olderEvent.kind === 'reading' &&
              olderEvent.place.book === book &&
              olderEvent.place.at < beforeEntry.at
            ) {
              expect(afterEntry).toEqual(beforeEntry)
            }
          }

          for (const [key, beforeEntry] of Object.entries(normalizedBefore.listening)) {
            const afterEntry = normalizedAfter.listening[key]
            expect(afterEntry).toBeDefined()
            expect(afterEntry?.at).toBeGreaterThanOrEqual(beforeEntry.at)
            if (
              olderEvent.kind === 'listening' &&
              itemKey(olderEvent.place) === key &&
              olderEvent.place.at < beforeEntry.at
            ) {
              expect(afterEntry).toEqual(beforeEntry)
            }
          }

          if (normalizedBefore.settings) {
            expect(normalizedAfter.settings).not.toBeNull()
            expect(normalizedAfter.settings?.at).toBeGreaterThanOrEqual(normalizedBefore.settings.at)
            if (olderEvent.kind === 'settings' && olderEvent.place.at < normalizedBefore.settings.at) {
              expect(normalizedAfter.settings).toEqual(normalizedBefore.settings)
            }
          }
        },
      ),
    )
  })

  it('resolves equal-timestamp ties in favour of the server, writing locally iff values differ and never pushing local', async () => {
    const tieTimestampArb = fc.integer({ min: 1_000, max: 1_000_000 })
    const tieArb = fc.record({
      book: fc.constantFrom(...BOOKS),
      localCh: fc.integer({ min: 1, max: 20 }),
      localPage: fc.integer({ min: 1, max: 30 }),
      remoteCh: fc.integer({ min: 1, max: 20 }),
      remotePage: fc.integer({ min: 1, max: 30 }),
      localDevice: fc.constantFrom(...DEVICES),
      remoteDevice: fc.constantFrom(...DEVICES),
      localMs: fc.option(fc.integer({ min: 0, max: 3_600_000 }), { nil: null }),
      remoteMs: fc.option(fc.integer({ min: 0, max: 3_600_000 }), { nil: null }),
      localVoiceOffset: fc.integer({ min: 0, max: 500 }),
      remoteVoiceOffset: fc.integer({ min: 0, max: 500 }),
      localValues: syncedSettingsArb,
      remoteValues: syncedSettingsArb,
      sharedAt: tieTimestampArb,
    })

    await assertProperty(
      fc.property(tieArb, (scenario) => {
        const localPlace = readingPlaceOf(
          scenario.book,
          scenario.localCh,
          scenario.localPage,
          scenario.sharedAt,
          scenario.localDevice,
        )
        const remotePlace = readingPlaceOf(
          scenario.book,
          scenario.remoteCh,
          scenario.remotePage,
          scenario.sharedAt,
          scenario.remoteDevice,
        )
        const remoteVoice: ListeningPlace = {
          book: scenario.book,
          kind: 'voice',
          chapter: scenario.remoteCh - 1,
          position: { chapter: `chapter-${scenario.remoteCh}`, page: scenario.remotePage },
          offset: scenario.remoteVoiceOffset,
          at: scenario.sharedAt,
          device: scenario.remoteDevice,
        }

        const localState: LocalState = {
          account: ACCOUNT,
          reading: [
            {
              bookSlug: localPlace.book,
              bookTitle: localPlace.bookTitle,
              chapterTitle: localPlace.chapterTitle,
              href: localPlace.href,
              at: scenario.sharedAt,
              position: localPlace.position,
              label: localPlace.label,
              device: localPlace.device,
            },
          ],
          listening: [
            { kind: 'episode', book: scenario.book, episode: 'ep_1', ms: scenario.localMs, at: scenario.sharedAt },
            {
              kind: 'voice',
              book: scenario.book,
              saved: {
                v: 1,
                chapter: scenario.localCh - 1,
                position: { chapter: `chapter-${scenario.localCh}`, page: scenario.localPage },
                offset: scenario.localVoiceOffset,
                at: scenario.sharedAt,
              },
              at: scenario.sharedAt,
            },
          ],
          settings: { values: scenario.localValues, at: scenario.sharedAt },
        }
        const remoteState: Ready = {
          state: 'ready',
          reading: [remotePlace],
          listening: [
            {
              book: scenario.book,
              kind: 'episode',
              episode: 'ep_1',
              positionMs: scenario.remoteMs,
              at: scenario.sharedAt,
              device: scenario.remoteDevice,
            },
            remoteVoice,
          ],
          settings: { values: scenario.remoteValues, at: scenario.sharedAt, device: scenario.remoteDevice },
        }

        const merged = merge(localState, remoteState, ACCOUNT)
        expect(merged.push).toEqual({})

        const readingDiffers =
          localPlace.href !== remotePlace.href ||
          localPlace.chapterTitle !== remotePlace.chapterTitle ||
          localPlace.label !== remotePlace.label ||
          localPlace.device !== remotePlace.device
        const episodeDiffers = scenario.localMs !== scenario.remoteMs
        const voiceDiffers =
          scenario.localCh !== scenario.remoteCh ||
          scenario.localPage !== scenario.remotePage ||
          scenario.localVoiceOffset !== scenario.remoteVoiceOffset
        const settingsDiffer =
          scenario.localValues.theme !== scenario.remoteValues.theme ||
          scenario.localValues.font !== scenario.remoteValues.font ||
          scenario.localValues.leading !== scenario.remoteValues.leading ||
          scenario.localValues.measure !== scenario.remoteValues.measure

        expect(merged.changed.includes('reading')).toBe(readingDiffers)
        expect(Boolean(merged.write.reading)).toBe(readingDiffers)

        expect(merged.changed.includes('listening')).toBe(episodeDiffers || voiceDiffers)
        expect(Boolean(merged.write.listening)).toBe(episodeDiffers || voiceDiffers)

        expect(merged.changed.includes('settings')).toBe(settingsDiffer)
        expect(Boolean(merged.write.settings)).toBe(settingsDiffer)

        const after = normalizeLocal(applyLocalChanges(localState, merged.write))
        expect(after.reading[scenario.book]?.href).toBe(remotePlace.href)
        expect(after.reading[scenario.book]?.device).toBe(remotePlace.device)
        expect(after.listening[itemKey({ kind: 'episode', book: scenario.book, episode: 'ep_1' })]).toEqual({
          kind: 'episode',
          book: scenario.book,
          episode: 'ep_1',
          ms: scenario.remoteMs,
          at: scenario.sharedAt,
        })
        expect(after.listening[itemKey({ kind: 'voice', book: scenario.book })]).toEqual(
          localListeningFromRemote(remoteVoice),
        )
        expect(after.settings).toEqual({ values: scenario.remoteValues, at: scenario.sharedAt })
      }),
    )
  })
})

describe('client sync outbox properties', () => {
  it('coalesces duplicates, converges across permutations and never lets an older write overwrite a newer held write', async () => {
    await assertProperty(
      fc.asyncProperty(
        distinctEventsArb,
        fc.array(fc.integer(), { minLength: 16, maxLength: 16 }),
        async (events, permKeys) => {
          const writes = events.map(outboxWriteFromEvent)
          const permuted = shuffleByKeys(writes, permKeys)
          const duplicated = [...writes, ...permuted]

          const fromOriginal = await flushOutboxItems(writes)
          const fromPermuted = await flushOutboxItems(permuted)
          const fromDuplicated = await flushOutboxItems(duplicated)

          expect(fromPermuted).toEqual(fromOriginal)
          expect(fromDuplicated).toEqual(fromOriginal)

          const expectedMaxByKey = new Map<string, OutboxItem>()
          for (const write of writes) {
            const key = 'values' in write ? itemKey('settings') : itemKey(write)
            const prev = expectedMaxByKey.get(key)
            if (!prev || write.at > prev.at) expectedMaxByKey.set(key, write)
          }

          expect(fromOriginal).toEqual(expectedMaxByKey)
        },
      ),
    )
  })
})
