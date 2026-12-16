import { type NotePage, pointCount } from './format.ts'
import { strokeRadius } from './outline.ts'
import { PAGE_HEIGHT } from './page.ts'

/** The least height a note shows at in the book's text, in page units: 3 cm of an A4 page. */
export const STRIP_MIN = 300

/** The blank paper left below the lowest ink. */
const MARGIN = 60

/** The least height of a strip that is open to write in, and how much paper it has below the ink. */
const OPEN_MIN = 700
const OPEN_ROOM = 300

/** How far down the page its ink reaches, in page units, or 0 with none. */
function lowestInk(page: NotePage): number {
  let lowest = 0
  for (const stroke of page.strokes) {
    const radius = strokeRadius(stroke)
    for (let i = 0; i < pointCount(stroke); i++) {
      lowest = Math.max(lowest, (stroke.points[i * 3 + 1] as number) + radius)
    }
  }
  return lowest
}

/** How tall a note's first page shows in the book's text, in page units: cropped a little below its lowest ink. */
export const stripHeight = (page: NotePage): number =>
  Math.min(PAGE_HEIGHT, Math.max(STRIP_MIN, Math.ceil(lowestInk(page)) + MARGIN))

/** How tall that page shows while it is open to write in: with room below the ink to go on. */
export const openStripHeight = (page: NotePage): number =>
  Math.min(PAGE_HEIGHT, Math.max(OPEN_MIN, stripHeight(page) + OPEN_ROOM))
