import { escapeXml } from '~/shared/content/cover'
import type { HighlightColor } from '~/shared/highlights/colors'
import { SITE_NAME } from '~/shared/lib/site'
import { brandMarkSvg } from '~/shared/pwa/app-icon'
import { LINE_HEIGHT, layoutQuote, oneLine } from './layout.ts'

/** The highlight colours as the reader's light theme draws its swatches (`--r-hl-*` in app.css). */
export const QUOTE_COLORS: Record<HighlightColor, string> = {
  yellow: '#FACC15',
  green: '#4ADE80',
  blue: '#60A5FA',
  pink: '#F472B6',
}

export interface QuoteCard {
  text: string
  title: string
  author: string
  color: HighlightColor
}

const WIDTH = 1080
const HEIGHT = 1350
const LEFT = 110
const PAPER = '#FBF8F1'
const INK = '#1C1B19'
const MUTED = '#6B6457'

/** The space the passage and its credit are centred in, above the wordmark. */
const AREA = { top: 110, bottom: 1170 }
const TITLE = { size: 40, gap: 72, units: 38 }
const AUTHOR = { size: 34, gap: 50, units: 46 }

/** Characters XML 1.0 can't hold, such as control characters and lone surrogates: resvg refuses an SVG with one. */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu

const xmlSafe = (value: string) => value.replace(NOT_XML, '')

const text = (y: number, attributes: string, content: string, x = LEFT) =>
  `<text x="${x}" y="${y.toFixed(1)}" font-family="Literata" ${attributes}>${content}</text>`

/**
 * A highlight as a 1080×1350 quote card: the passage on paper with a bar in the highlight's colour down the left edge,
 * then the book's title and author, and Folio's wordmark. It carries nothing else: no note, page or link.
 */
export function renderQuoteSvg(card: QuoteCard): string {
  const title = xmlSafe(card.title)
  const author = xmlSafe(card.author)
  const { color } = card
  const { lines, fontSize } = layoutQuote(xmlSafe(card.text))
  const lineHeight = fontSize * LINE_HEIGHT
  const creditHeight = TITLE.gap + TITLE.size + (author ? AUTHOR.gap : 0)
  const height = lines.length * lineHeight + creditHeight
  const top = AREA.top + Math.max(0, (AREA.bottom - AREA.top - height) / 2)
  const passageLines = lines.flatMap((line, i) =>
    line ? [text(top + fontSize + i * lineHeight, `fill="${INK}" font-size="${fontSize}"`, escapeXml(line))] : [],
  )
  const titleY = top + lines.length * lineHeight + TITLE.gap
  const credit = [
    text(titleY, `fill="${INK}" font-size="${TITLE.size}" font-weight="600"`, escapeXml(oneLine(title, TITLE.units))),
    author
      ? text(
          titleY + AUTHOR.gap,
          `fill="${MUTED}" font-size="${AUTHOR.size}" font-style="italic"`,
          escapeXml(oneLine(author, AUTHOR.units)),
        )
      : '',
  ]
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">`,
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${PAPER}"/>`,
    `<rect width="12" height="${HEIGHT}" fill="${QUOTE_COLORS[color]}"/>`,
    ...passageLines,
    ...credit,
    brandMarkSvg({ x: LEFT, y: 1237, size: 26 }),
    text(1262, `fill="${INK}" font-size="34" font-weight="600"`, escapeXml(SITE_NAME), LEFT + 34),
    '</svg>',
  ].join('')
}
