import { Trans } from '@lingui/react/macro'
import type { SiteContact } from '~/server/config'
import { legalLink } from './LegalPage'

/** The site's contact on a legal page: its email address or page, or words that ask the owner when it has none. */
export function Contact({ contact }: { contact: SiteContact | null }) {
  if (contact?.kind === 'email')
    return (
      <a href={`mailto:${contact.value}`} className={legalLink} data-testid="legal-contact">
        {contact.value}
      </a>
    )
  if (contact?.kind === 'url')
    return (
      <a href={contact.value} className={legalLink} rel="noopener" data-testid="legal-contact">
        {contact.value}
      </a>
    )
  return (
    <Trans comment="Said in place of the site's contact when it has none, as in “Write to ask the site’s owner with:”">
      ask the site’s owner
    </Trans>
  )
}
