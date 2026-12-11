import '@tanstack/react-start/server-only'
import type { Db } from './db.ts'

/** The sites Folio spaces its requests to, by the row each has in `outbound_turns`. */
export type OutboundService = 'open-library' | 'gutenberg'

export interface Spacing {
  /** The time between two requests' starts. */
  spacingMs: number
  /** The longest a request waits for its turn before it is answered busy instead. */
  maxWaitMs: number
}

/**
 * Takes the next turn to send a request to `service`, and answers when it starts, or null when that would be more than
 * `maxWaitMs` away. Kept in Postgres, so every app process takes from the same turns and the site sees one request a
 * spacing whichever sends it (#154). One upsert reads and moves the next start under the row's lock.
 */
export async function takeTurn(db: Db, service: OutboundService, spacing: Spacing, now = new Date()) {
  const rows = await db<{ start: Date }[]>`
    insert into outbound_turns as turn (service, next_start)
    values (${service}, ${now}::timestamptz + make_interval(secs => ${spacing.spacingMs / 1000}))
    on conflict (service) do update
      set next_start = greatest(${now}::timestamptz, turn.next_start) + make_interval(secs => ${spacing.spacingMs / 1000})
      where greatest(${now}::timestamptz, turn.next_start) <= ${now}::timestamptz + make_interval(secs => ${spacing.maxWaitMs / 1000})
    returning next_start - make_interval(secs => ${spacing.spacingMs / 1000}) as start`
  return rows[0]?.start ?? null
}
