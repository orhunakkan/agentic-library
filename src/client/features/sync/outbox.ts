import { isTimeZone } from '~/shared/reading-stats/days'
import {
  isNewer,
  itemKey,
  type ListeningWrite,
  MAX_BATCH_ITEMS,
  type ReadingWrite,
  type SettingsWrite,
  type SyncBatch,
  type TimeWrite,
} from '~/shared/sync/sync'
import { type SendResult, sendBatch } from './sync-client'

export type OutboxItem = ReadingWrite | ListeningWrite | SettingsWrite | TimeWrite

type Group = 'reading' | 'listening' | 'settings' | 'time'

function groupOf(item: OutboxItem): Group {
  if ('values' in item) return 'settings'
  if ('seconds' in item) return 'time'
  if ('kind' in item) return 'listening'
  return 'reading'
}
const keyOf = (item: OutboxItem) => ('values' in item ? itemKey('settings') : itemKey(item))

const SEND_AFTER_MS: Record<Group, number> = {
  reading: 10_000,
  settings: 10_000,
  listening: 30_000,
  time: 60_000,
}
const GROUPS = Object.keys(SEND_AFTER_MS) as Group[]
/** How long to wait before sending again after each failure in a row; the last wait repeats. */
export const RETRY_MS = [10_000, 30_000, 60_000, 300_000] as const

export interface OutboxDeps {
  send: (batch: SyncBatch, options: { keepalive: boolean }) => Promise<SendResult>
  now: () => number
  setTimer: (run: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
  zone: () => string | null
}

export interface Outbox {
  enable: (account: string | null) => void
  add: (item: OutboxItem) => void
  flush: (options?: { keepalive?: boolean }) => Promise<void>
  size: () => number
  timeSize: () => number
}

interface Held {
  group: Group
  item: OutboxItem
}

/** When the next send is due: the earliest of each waiting group's first add plus its delay, or Infinity. */
function earliestDue(waitingSince: Record<Group, number | null>): number {
  return Math.min(
    ...GROUPS.map((group) => {
      const since = waitingSince[group]
      return since === null ? Number.POSITIVE_INFINITY : since + SEND_AFTER_MS[group]
    }),
  )
}

/** Splits held writes into request batches: reading, listening and settings chunks first, then time chunks. */
function buildBatches(entries: Iterable<Held>, zone: () => string | null): { batch: SyncBatch; entries: Held[] }[] {
  const all = [...entries]
  const time = all.filter((entry) => entry.group === 'time')
  const reading = all.filter((entry) => entry.group === 'reading')
  const listening = all.filter((entry) => entry.group === 'listening')
  const settings = all.find((entry) => entry.group === 'settings')
  const out: { batch: SyncBatch; entries: Held[] }[] = []
  const count = Math.max(reading.length, listening.length, settings ? 1 : 0)
  for (let i = 0; i < count; i += MAX_BATCH_ITEMS) {
    const readingChunk = reading.slice(i, i + MAX_BATCH_ITEMS)
    const listeningChunk = listening.slice(i, i + MAX_BATCH_ITEMS)
    const heldSettings = i === 0 ? settings : undefined
    const batch: SyncBatch = {}
    if (readingChunk.length) batch.reading = readingChunk.map((entry) => entry.item as ReadingWrite)
    if (listeningChunk.length) batch.listening = listeningChunk.map((entry) => entry.item as ListeningWrite)
    if (heldSettings) batch.settings = heldSettings.item as SettingsWrite
    out.push({ batch, entries: [...readingChunk, ...listeningChunk, ...(heldSettings ? [heldSettings] : [])] })
  }
  for (let i = 0; i < time.length; i += MAX_BATCH_ITEMS) {
    const timeChunk = time.slice(i, i + MAX_BATCH_ITEMS)
    const currentZone = zone()
    const batch: SyncBatch = { time: timeChunk.map((entry) => entry.item as TimeWrite) }
    if (currentZone !== null) batch.zone = currentZone
    out.push({ batch, entries: timeChunk })
  }
  return out
}

function emptyWaiting(): Record<Group, number | null> {
  return { reading: null, settings: null, listening: null, time: null }
}

function retryDelay(failures: number): number {
  return RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? 0
}

/** Removes each sent entry from `held` unless a newer write for the same key replaced it while sending. */
function dropUnchanged(held: Map<string, Held>, entries: Held[]) {
  for (const entry of entries) {
    const key = keyOf(entry.item)
    if (held.get(key) === entry) held.delete(key)
  }
}

export function createOutbox(deps: OutboxDeps): Outbox {
  let account: string | null = null
  let epoch = 0
  const held = new Map<string, Held>()
  const waitingSince = emptyWaiting()
  const clearWaiting = () => {
    for (const group of GROUPS) waitingSince[group] = null
  }
  let failures = 0
  let retryAt: number | null = null
  let timer: unknown = null
  let running: Promise<void> = Promise.resolve()

  const cancelTimer = () => {
    if (timer !== null) deps.clearTimer(timer)
    timer = null
  }

  const markWaiting = (group: Group) => {
    waitingSince[group] ??= deps.now()
  }

  const schedule = () => {
    cancelTimer()
    if (account === null || held.size === 0) return
    const at = retryAt ?? earliestDue(waitingSince)
    if (!Number.isFinite(at)) return
    timer = deps.setTimer(
      () => {
        timer = null
        void flush()
      },
      Math.max(0, at - deps.now()),
    )
  }

  const enable = (next: string | null) => {
    if (next === account) return
    epoch++
    held.clear()
    clearWaiting()
    failures = 0
    retryAt = null
    cancelTimer()
    account = next
  }

  const add = (item: OutboxItem) => {
    if (account === null) return
    const key = keyOf(item)
    const there = held.get(key)
    if (there && isNewer(there.item.at, item.at)) return
    const group = groupOf(item)
    held.set(key, { group, item })
    markWaiting(group)
    if (retryAt === null) schedule()
  }

  const drain = async (keepalive: boolean) => {
    if (account === null || held.size === 0) return
    const mine = epoch
    cancelTimer()
    clearWaiting()
    const out = buildBatches(held.values(), deps.zone)
    const sending = keepalive ? out.map(({ batch }) => deps.send(batch, { keepalive })) : null
    for (const [i, { batch, entries }] of out.entries()) {
      const result = await (sending?.[i] ?? deps.send(batch, { keepalive }))
      if (mine !== epoch) return
      if (result === 'signed_out') {
        enable(null)
        return
      }
      if (result === 'failed') {
        retryAt = deps.now() + retryDelay(failures)
        failures++
        schedule()
        return
      }
      dropUnchanged(held, entries)
      failures = 0
      retryAt = null
    }
    for (const entry of held.values()) markWaiting(entry.group)
    schedule()
  }

  const flush = ({ keepalive = false }: { keepalive?: boolean } = {}) => {
    if (keepalive) {
      const leaving = drain(true)
      running = running.then(() => leaving)
      return leaving
    }
    running = running.then(() => drain(keepalive))
    return running
  }

  return {
    enable,
    add,
    flush,
    size: () => held.size,
    timeSize: () => [...held.values()].filter((entry) => entry.group === 'time').length,
  }
}

export function deviceZone(): string | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return isTimeZone(zone) ? zone : null
}

let instance: Outbox | null = null

const app = (): Outbox => {
  instance ??= createOutbox({
    send: sendBatch,
    now: () => Date.now(),
    setTimer: (run, ms) => globalThis.setTimeout(run, ms),
    clearTimer: (t) => globalThis.clearTimeout(t as ReturnType<typeof setTimeout>),
    zone: deviceZone,
  })
  return instance
}

export const syncOutbox: Outbox = {
  enable: (account) => app().enable(account),
  add: (item) => app().add(item),
  flush: (options) => app().flush(options),
  size: () => app().size(),
  timeSize: () => app().timeSize(),
}
