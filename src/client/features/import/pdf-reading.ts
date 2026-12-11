import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatNumber } from '~/shared/i18n/intl-format'
import type { PdfLayoutReport, PdfOverrides, PdfStyle, StyleKind } from '~/shared/import/pdf/types'

const CHAPTERS_TEXT: Record<PdfLayoutReport['chapters'], MessageDescriptor> = {
  outline: msg`chapters from the PDF’s bookmarks`,
  headings: msg`chapters from the headings`,
  single: msg`one chapter: no chapter headings were found`,
}

/** What reading the PDF found, part by part, which the page joins with middle dots. */
export function readingSummary(report: PdfLayoutReport): MessageDescriptor[] {
  const { pages, twoColumnPages, furniturePages, pictures } = report
  const parts = [msg`${plural(pages, { one: '# page', other: '# pages' })}`, CHAPTERS_TEXT[report.chapters]]
  if (twoColumnPages) parts.push(msg`two columns on ${plural(twoColumnPages, { one: '# page', other: '# pages' })}`)
  if (furniturePages)
    parts.push(
      msg`page numbers and running headers left out on ${plural(furniturePages, { one: '# page', other: '# pages' })}`,
    )
  if (pictures) parts.push(msg`${plural(pictures, { one: '# picture', other: '# pictures' })} cropped from the pages`)
  return parts
}

export const KIND_LABELS: readonly { kind: StyleKind; label: MessageDescriptor }[] = [
  { kind: 'chapter', label: msg`Chapter title` },
  { kind: 'h3', label: msg`Section heading` },
  { kind: 'h4', label: msg`Subheading` },
  { kind: 'body', label: msg`Body text` },
  { kind: 'code', label: msg`Code` },
  { kind: 'drop', label: msg`Leave out` },
]

/** A style's font, as the PDF names it, and its size in points, written as the page's locale writes numbers. */
export function fontText(style: PdfStyle, locale: string): MessageDescriptor {
  const { font } = style
  const size = formatNumber(locale, style.size)
  return msg`${font}, ${size}pt`
}

/** A style's share of the text, as a percentage in the page's locale: 92%, 0.5% or <0.1%. */
export function shareText(style: PdfStyle, styles: readonly PdfStyle[], locale: string): string {
  const total = styles.reduce((n, s) => n + s.chars, 0)
  const share = total ? style.chars / total : 0
  const percent = (value: number, digits: number) =>
    formatNumber(locale, value, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })
  if (share >= 0.01) return percent(share, 0)
  return share < 0.001 ? `<${percent(0.001, 1)}` : percent(share, 1)
}

export const kindOf = (style: PdfStyle, overrides: PdfOverrides): StyleKind =>
  overrides.styles?.[style.key] ?? style.guess

export const bodyOf = (styles: readonly PdfStyle[]): PdfStyle | undefined =>
  styles.reduce<PdfStyle | undefined>((best, s) => (!best || s.chars > best.chars ? s : best), undefined)

export const sampleScale = (style: PdfStyle, body: PdfStyle | undefined): number =>
  Math.min(2, Math.max(0.75, body ? style.size / body.size : 1))

export const withKind = (overrides: PdfOverrides, style: PdfStyle, kind: StyleKind): PdfOverrides => ({
  ...overrides,
  styles: { ...overrides.styles, [style.key]: kind },
})

export const chapterSource = (report: PdfLayoutReport): 'outline' | 'headings' =>
  report.chapters === 'outline' ? 'outline' : 'headings'
