import '@tanstack/react-start/server-only'
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { type CoverInput, escapeXml, renderCoverSvg, wrapTitle } from '~/shared/content/cover'
import { brandMarkSvg } from '~/shared/pwa/app-icon'
import { cardTimeLine, yearNumberLines } from '~/shared/reading-stats/year-copy'
import type { YearReview } from '~/shared/reading-stats/year-review'
import { OG_COLORS, type OgImage } from '../og.ts'

/** A cover on the card: the book's own image, embedded, or the inputs for a generated cover. */
export type CardCover = { image: Pick<OgImage, 'type' | 'base64'> } | { generated: CoverInput }

export const MAX_CARD_COVERS = 6

const WIDTH = 1080
const HEIGHT = 1350
const LEFT = 90
const FONT = 'font-family="Literata"'

const COVER = { top: 800, width: 132, height: 198, gap: 21.6 }
/** The most-highlighted title's longest line, in characters, before it is cut. */
const TITLE_CHARS = 30
/**
 * The time line's size: 132 for up to 11 characters, which every English line fits, and 104 for a longer one, such as
 * “1.234 Stunden”, which would otherwise run off the card.
 */
const timeSize = (line: string) => (line.length > 11 ? 104 : 132)

const text = (x: number, y: number, attributes: string, content: string) =>
  `<text x="${x}" y="${y}" ${FONT} ${attributes}>${content}</text>`

function coverArt(cover: CardCover, i: number): string {
  const x = (LEFT + i * (COVER.width + COVER.gap)).toFixed(1)
  const box = `x="${x}" y="${COVER.top}" width="${COVER.width}" height="${COVER.height}"`
  if ('generated' in cover)
    return renderCoverSvg(cover.generated, { fontFamily: 'Literata' }).replace('<svg ', `<svg ${box} `)
  const { type, base64 } = cover.image
  return `<clipPath id="cover-${i}"><rect ${box} rx="4"/></clipPath><image ${box} preserveAspectRatio="xMidYMid slice" clip-path="url(#cover-${i})" href="data:${type};base64,${base64}"/>`
}

/** The title on one line, cut with an ellipsis when it would wrap. */
function oneLine(title: string): string {
  const [first = '', ...rest] = wrapTitle(title, TITLE_CHARS)
  return rest.length > 0 ? `${first}…` : first
}

/** The words before the most-highlighted book's title, which follows them on the same line. */
const mostHighlighted = (i18n: I18n) =>
  i18n._(
    msg({
      message: 'Most highlighted:',
      comment:
        'On the year card, before a book’s title on the same line. At most 18 characters, to leave the title room.',
    }),
  )

/**
 * The year in review as a 1080×1350 card in the reader's language, in the link previews' colours and Literata
 * throughout. With `titles`, it shows up to six covers and the most-highlighted book; without, it names no book. It
 * never carries the reader's name.
 */
export function renderYearCardSvg(
  i18n: I18n,
  review: YearReview,
  covers: readonly CardCover[],
  options: { titles: boolean },
): string {
  const { from, to, glow, eyebrow: accent, subtitle: muted } = OG_COLORS
  const { year } = review
  const eyebrow = review.complete
    ? `FOLIO · ${year}`
    : i18n._(msg({ message: `FOLIO · ${year} SO FAR`, comment: 'In capitals, as the year card’s top line.' }))
  const lines = yearNumberLines(i18n, review)
  const time = cardTimeLine(i18n, review.readingSeconds + review.listeningSeconds)
  const numbers = lines.map((line, i) => text(LEFT, 490 + i * 66, 'fill="#ffffff" font-size="44"', escapeXml(line)))
  const shownCovers = options.titles ? covers.slice(0, MAX_CARD_COVERS).map(coverArt).join('') : ''
  const most =
    options.titles && review.mostHighlighted
      ? text(
          LEFT,
          1100,
          `fill="${muted}" font-size="36"`,
          `${escapeXml(mostHighlighted(i18n))} <tspan font-style="italic" fill="#ffffff">${escapeXml(oneLine(review.mostHighlighted.title))}</tspan>`,
        )
      : ''
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><radialGradient id="glow" cx=".85" cy=".08" r=".75"><stop offset="0" stop-color="${glow}" stop-opacity=".18"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient></defs>`,
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/><rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow)"/>`,
    text(LEFT, 160, `fill="${accent}" font-size="28" font-weight="600" letter-spacing="6"`, escapeXml(eyebrow)),
    text(LEFT, 310, `fill="#ffffff" font-size="${timeSize(time)}" font-weight="600"`, escapeXml(time)),
    text(LEFT, 375, `fill="${muted}" font-size="36"`, escapeXml(i18n._(msg`reading and listening`))),
    ...numbers,
    shownCovers,
    most,
    brandMarkSvg({ x: LEFT, y: 1237, size: 26 }),
    text(LEFT + 34, 1262, 'fill="#ffffff" font-size="34" font-weight="600"', 'Folio'),
    '</svg>',
  ].join('')
}
