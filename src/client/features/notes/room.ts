import { pointCount, type Stroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_PAGE, MAX_STROKES_PER_PAGE } from '~/shared/notes/limits'

/** How many more strokes and points a page can take before it reaches a limit the server holds it to. */
export interface PageRoom {
  strokes: number
  points: number
}

export const FULL_ROOM: PageRoom = { strokes: MAX_STROKES_PER_PAGE, points: MAX_POINTS_PER_PAGE }

export function pageRoom(strokes: readonly Stroke[]): PageRoom {
  let points = 0
  for (const stroke of strokes) points += pointCount(stroke)
  return { strokes: MAX_STROKES_PER_PAGE - strokes.length, points: MAX_POINTS_PER_PAGE - points }
}

/** Whether the page can take no more ink. */
export const isFull = (room: PageRoom): boolean => room.strokes <= 0 || room.points <= 0
