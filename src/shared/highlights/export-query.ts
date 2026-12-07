import { CITATION_STYLES, type CitationStyle } from './citation.ts'

export const EXPORT_FORMATS = ['markdown', 'csv', 'json'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export interface ExportQuery {
  format: ExportFormat
  cite: CitationStyle | null
}

const oneOf = <T extends string>(allowed: readonly T[], value: string | null): T | null =>
  allowed.find((option) => option === value) ?? null

/** What an export link asks for. A missing or unknown value is the default, so old links keep working. */
export function parseExportQuery(params: URLSearchParams): ExportQuery {
  return {
    format: oneOf(EXPORT_FORMATS, params.get('format')) ?? 'markdown',
    cite: oneOf(CITATION_STYLES, params.get('cite')),
  }
}
