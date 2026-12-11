import { useLingui } from '@lingui/react/macro'
import { TextField } from '~/client/features/account/ui'

/**
 * A book's language, as the book and audiobook reviews and the book page's details take it; its pattern is the
 * server's LANGUAGE_TAG. `note` adds a sentence to the hint.
 */
export function LanguageField({
  value,
  onChange,
  note,
  'data-testid': testId,
}: {
  value: string
  onChange: (language: string) => void
  note?: string
  'data-testid': string
}) {
  const { t } = useLingui()
  return (
    <TextField
      label={t`Language`}
      name="language"
      data-testid={testId}
      hint={note ? t`A tag such as en or pt-BR. ${note}` : t`A tag such as en or pt-BR`}
      required
      maxLength={35}
      pattern="[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,4}"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
