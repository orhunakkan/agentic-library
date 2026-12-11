import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button, mutedText, Section, TextField } from '~/client/features/account/ui'

export const MAIL_OFFER = msg`Get a private address to send newsletters and book files to Folio.`
export const MAIL_HELP = msg`Subscribe to newsletters with it, or forward them to it. Send an EPUB, PDF, Markdown or ZIP file as an attachment, up to 20 MB. Keep the address to yourself: anyone who has it can send you mail. If it leaks, make a new one.`
export const MAIL_NEW_WARNING = msg`Your current address will stop working at once.`

const textButton =
  'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'

/** A plain form post to the Articles page, so the address can be changed without JavaScript. */
function MailForm({ intent, children }: { intent: 'mail-on' | 'mail-new' | 'mail-off'; children: React.ReactNode }) {
  return (
    <form method="post" action="/account/articles">
      <input type="hidden" name="intent" value={intent} />
      {children}
    </form>
  )
}

/**
 * The reader's private email address on the Articles page: an offer to get one, or the address with Copy, a new
 * address (asked first, in a disclosure that works without JavaScript) and Turn off.
 */
export function MailAddressSection({ address, hydrated }: { address: string | null; hydrated: boolean }) {
  const { t } = useLingui()
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)

  const copy = async () => {
    if (!address) return
    try {
      await navigator.clipboard.writeText(address)
      setCopied('yes')
    } catch {
      setCopied('failed')
    }
  }

  return (
    <Section id="mail-address" title={t`Your Folio email address`}>
      {address === null ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p className={mutedText}>{t(MAIL_OFFER)}</p>
          <MailForm intent="mail-on">
            <Button variant="secondary" className="shrink-0" data-testid="mail-address-on">
              {t`Get an address`}
            </Button>
          </MailForm>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <TextField
              label={t`Your address`}
              name="mail-address"
              readOnly
              value={address}
              spellCheck={false}
              className="min-w-0 flex-1"
              onFocus={(event) => event.currentTarget.select()}
              data-testid="mail-address"
            />
            {hydrated && (
              <Button
                type="button"
                variant="secondary"
                className="shrink-0"
                onClick={() => void copy()}
                data-testid="mail-address-copy"
              >
                {t`Copy`}
              </Button>
            )}
          </div>
          <p
            className="mt-2 min-h-[1.5em] text-[13.5px] text-muted"
            aria-live="polite"
            data-testid="mail-address-copied"
          >
            {copied === 'yes' && t`Copied.`}
            {copied === 'failed' && t`Couldn’t copy it. Select the address and copy it yourself.`}
          </p>
          <p className={`mt-2 ${mutedText}`}>{t(MAIL_HELP)}</p>
          <div className="mt-4 flex flex-wrap items-start gap-x-6 gap-y-3 text-[14.5px]">
            <details className="group">
              <summary className={`cursor-pointer list-none ${textButton}`} data-testid="mail-address-new">
                {t`New address`}
              </summary>
              <div className="mt-3 rounded-xl border border-line bg-page p-4">
                <p className="text-ink">{t(MAIL_NEW_WARNING)}</p>
                <MailForm intent="mail-new">
                  <Button className="mt-3" data-testid="mail-address-new-confirm">
                    {t`Make a new address`}
                  </Button>
                </MailForm>
              </div>
            </details>
            <MailForm intent="mail-off">
              <button type="submit" className={textButton} data-testid="mail-address-off">
                {t`Turn off`}
              </button>
            </MailForm>
          </div>
        </>
      )}
    </Section>
  )
}
