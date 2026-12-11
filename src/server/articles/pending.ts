import '@tanstack/react-start/server-only'
import { isObject } from '../../shared/lib/json-shape.ts'
import type { Db } from '../db.ts'
import { HANDOFFS, handOff, pickUp, takeUp } from '../handoffs.ts'

/**
 * Articles fetched for their preview, waiting to be saved, with the pictures each preview may load. Kept in Postgres
 * (`handoffs.ts`), so the save and the picture requests find the fetch whichever app process they reach.
 */

export const PENDING_TTL_MS = HANDOFFS['article-fetch'].maxAgeMs
export const PENDING_PER_USER = HANDOFFS['article-fetch'].keep

export interface PendingFetch {
  url: string
  pictures: ReadonlySet<string>
}

/** A stored fetch read back, or null when it isn't one. */
function pendingOf(value: unknown): PendingFetch | null {
  if (!isObject(value) || typeof value.url !== 'string' || !Array.isArray(value.pictures)) return null
  const pictures = value.pictures.filter((picture): picture is string => typeof picture === 'string')
  return { url: value.url, pictures: new Set(pictures) }
}

/** Holds a fetched article for the reader, and answers the id their save names it by. */
export function hold(db: Db, userId: number, url: string, pictures: readonly string[], now?: Date): Promise<string> {
  return handOff(db, userId, 'article-fetch', { url, pictures }, now)
}

export async function find(db: Db, userId: number, id: string, now?: Date): Promise<PendingFetch | null> {
  return pendingOf(await pickUp(db, userId, 'article-fetch', id, now))
}

/** The fetch, once: the save that takes it is the last to see it. */
export async function take(db: Db, userId: number, id: string, now?: Date): Promise<PendingFetch | null> {
  return pendingOf(await takeUp(db, userId, 'article-fetch', id, now))
}

export async function pictureAllowed(db: Db, userId: number, id: string, url: string, now?: Date): Promise<boolean> {
  return (await find(db, userId, id, now))?.pictures.has(url) ?? false
}
