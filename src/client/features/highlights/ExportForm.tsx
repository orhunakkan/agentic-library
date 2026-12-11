import { Trans, useLingui } from '@lingui/react/macro'
import { Download } from 'lucide-react'
import { useId } from 'react'
import { Button } from '~/client/features/account/ui'
import { CITATION_STYLES, type CitationStyle } from '~/shared/highlights/citation'
import { EXPORT_FORMATS, type ExportFormat } from '~/shared/highlights/export-query'

const FORMAT_NAMES: Record<ExportFormat, string> = { markdown: 'Markdown', csv: 'CSV', json: 'JSON' }

const STYLE_NAMES: Record<CitationStyle, string> = { apa: 'APA', mla: 'MLA', chicago: 'Chicago' }

const LABEL = 'block text-[13.5px] font-medium text-ink'

const SELECT =
  'mt-1.5 h-11 rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'

/**
 * Exports highlights in the format and citation style the reader picks. It is a plain GET form whose answer is an
 * attachment, so it works without JavaScript and the browser downloads the file and stays on the page. "None" sends
 * an empty `cite`, which the server reads as no citation.
 */
export function ExportForm({
  action,
  label,
  'data-testid': testId,
}: {
  /** The export address: one book's or every book's. */
  action: string
  /** The form's accessible name, saying what it exports. */
  label: string
  'data-testid': string
}) {
  const { t } = useLingui()
  const formatId = useId()
  const citeId = useId()
  return (
    <form
      method="get"
      action={action}
      aria-label={label}
      data-testid={testId}
      className="mt-5 flex flex-wrap items-end gap-3"
    >
      <div>
        <label htmlFor={formatId} className={LABEL}>
          <Trans>Format</Trans>
        </label>
        <select id={formatId} name="format" data-testid="highlights-export-format" className={SELECT}>
          {EXPORT_FORMATS.map((format) => (
            <option key={format} value={format}>
              {FORMAT_NAMES[format]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={citeId} className={LABEL}>
          <Trans>Citation</Trans>
        </label>
        <select id={citeId} name="cite" data-testid="highlights-export-cite" className={SELECT}>
          <option value="">{t`None`}</option>
          {CITATION_STYLES.map((style) => (
            <option key={style} value={style}>
              {STYLE_NAMES[style]}
            </option>
          ))}
        </select>
      </div>
      <Button variant="secondary" data-testid="highlights-export-submit" className="h-11">
        <Download className="size-4" aria-hidden />
        <Trans>Export</Trans>
      </Button>
    </form>
  )
}
