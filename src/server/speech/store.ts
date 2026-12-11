import '@tanstack/react-start/server-only'
import type { Db } from '../db.ts'

export const KEEP_DAYS = 31

/**
 * Deletes every reader's counts older than `KEEP_DAYS`, with the server's other sweeps. Recording a count trims the
 * reader's own too, but a reader who stops using online voices records none.
 */
export async function sweepSpeechUsage(db: Db): Promise<void> {
  await db`delete from speech_usage where minute < now() - make_interval(days => ${KEEP_DAYS})`
}

/** Which column a character is counted in: ElevenLabs' own, which its cost line reads, or every other voice's. */
export type CountedAs = 'elevenlabs' | 'other'

export interface UsageMinute {
  minute: Date
  /** Every online voice's characters in the minute, as the hourly limit counts them. */
  characters: number
}

export async function usageSince(db: Db, userId: number, since: Date): Promise<UsageMinute[]> {
  return db<UsageMinute[]>`
    select minute, characters + other_characters as characters from speech_usage
    where user_id = ${userId} and minute >= date_trunc('minute', ${since}::timestamptz)
    order by minute`
}

export async function charactersSince(db: Db, userId: number, since: Date): Promise<number> {
  const [row] = await db<{ total: string | null }[]>`
    select sum(characters) as total from speech_usage
    where user_id = ${userId} and minute >= date_trunc('minute', ${since}::timestamptz)`
  return Number(row?.total ?? 0)
}

export async function recordUsage(
  db: Db,
  userId: number,
  characters: number,
  now = new Date(),
  counts: CountedAs = 'elevenlabs',
): Promise<void> {
  const elevenLabs = counts === 'elevenlabs' ? characters : 0
  await db`
    with swept as (
      delete from speech_usage
      where user_id = ${userId} and minute < ${now}::timestamptz - make_interval(days => ${KEEP_DAYS})
    )
    insert into speech_usage (user_id, minute, characters, other_characters, requests)
    values (${userId}, date_trunc('minute', ${now}::timestamptz), ${elevenLabs}, ${characters - elevenLabs}, 1)
    on conflict (user_id, minute) do update set
      characters = speech_usage.characters + excluded.characters,
      other_characters = speech_usage.other_characters + excluded.other_characters,
      requests = speech_usage.requests + 1`
}

export async function usageLast30Days(db: Db, userId: number, now = new Date()): Promise<number> {
  return charactersSince(db, userId, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000))
}
