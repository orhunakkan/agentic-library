import { Trans, useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import { cn } from '~/client/lib/cn'
import { Button, mutedText, Section } from './ui'

/** A locale the reader may choose, with its name in its own language. */
export interface LanguageChoice {
  locale: string
  name: string
}

/**
 * The language of Folio's own pages: the browser's, or one with a catalogue. Books keep their own language. Saving
 * posts to the account page, which works without JavaScript and reloads the page in the new language.
 */
export function LanguageSection({ locale, choices }: { locale: string | null; choices: readonly LanguageChoice[] }) {
  const { t } = useLingui()
  const id = useId()
  const selected = choices.some((choice) => choice.locale === locale) ? (locale ?? '') : ''
  return (
    <Section id="language" title={t`Language`}>
      <form method="post" action="/account" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="intent" value="language" />
        <div>
          <label htmlFor={id} className="block text-[13.5px] font-medium text-ink">
            <Trans>Language</Trans>
          </label>
          <select
            id={id}
            name="locale"
            defaultValue={selected}
            data-testid="account-language"
            className="mt-1.5 h-11 rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
          >
            <option value="">{t`Same as this browser`}</option>
            {choices.map((choice) => (
              <option key={choice.locale} value={choice.locale} lang={choice.locale}>
                {choice.name}
              </option>
            ))}
          </select>
        </div>
        <Button variant="secondary" data-testid="account-language-save" className="h-11" aria-label={t`Save language`}>
          <Trans>Save</Trans>
        </Button>
      </form>
      <p className={cn(mutedText, 'mt-3')}>
        <Trans>The language of Folio’s menus and pages. Books keep their own.</Trans>
      </p>
    </Section>
  )
}
