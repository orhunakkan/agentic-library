import type { Pacer } from '~/server/pace'
import { raw } from './db-test'

/** Counts `count` events of `pacer` for `key` at `at`, as if that many requests had been made then. */
export async function fillPace(pacer: Pacer, key: string, count: number, at = new Date()): Promise<void> {
  if (count <= 0) return
  await raw`
    insert into pace_events (pacer, key, at)
    select ${pacer}, ${key}, ${at} from generate_series(1, ${count})`
}
