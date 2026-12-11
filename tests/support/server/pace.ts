import type { OutboundService } from '~/server/outbound-turns'
import type { Pacer } from '~/server/pace'
import { raw } from './db-test'

/** Counts `count` events of `pacer` for `key` at `at`, as if that many requests had been made then. */
export async function fillPace(pacer: Pacer, key: string, count: number, at = new Date()): Promise<void> {
  if (count <= 0) return
  await raw`
    insert into pace_events (pacer, key, at)
    select ${pacer}, ${key}, ${at} from generate_series(1, ${count})`
}

/** Forgets every site's next turn (`outbound_turns`), so the next request to each starts at once. */
export async function forgetTurns(): Promise<void> {
  await raw`delete from outbound_turns`
}

/** Sets when the next request to `service` may start, as if other requests had taken the turns before it. */
export async function turnAt(service: OutboundService, at: number): Promise<void> {
  await raw`
    insert into outbound_turns (service, next_start) values (${service}, ${new Date(at)})
    on conflict (service) do update set next_start = excluded.next_start`
}
