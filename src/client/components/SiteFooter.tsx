import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Link, useRouterState } from '@tanstack/react-router'
import { Globe } from 'lucide-react'
import { localeName } from '~/shared/i18n/locales'
import { SITE_NAME } from '~/shared/lib/site'
import { Logo } from './Logo'

/** The line every footer gives about uploads and covers, the home page's included. */
export const SITE_CREDIT = msg`Books you upload stay private to your account. A book without its own cover gets a generated one.`

const footerLink = 'font-medium whitespace-nowrap text-accent hover:text-accent-strong hover:underline'

/**
 * The footer on every page but the home page and the reader. `sourceUrl` is null when the code isn't linked. A
 * signed-in reader also gets a link to the language choice, named in the page's own language, the way out for one who
 * lands in a language they don't want.
 */
export function SiteFooter({ sourceUrl, signedIn }: { sourceUrl: string | null; signedIn: boolean }) {
  const inReader = useRouterState({ select: (s) => s.location.pathname.startsWith('/read/') })
  const { t, i18n } = useLingui()
  if (inReader) return null
  const language = localeName(i18n.locale)
  return (
    <footer
      data-chrome
      data-site-chrome
      className="mt-16 border-t border-line-soft"
      style={{ paddingBottom: 'var(--player-h)' }}
    >
      <div className="page-wrap flex flex-col gap-4 py-10 text-[14px] text-muted md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-2.5 text-ink">
          <Logo className="size-6" />
          <span className="font-display text-[17px] font-bold">{SITE_NAME}</span>
        </div>
        <p className="max-w-xl">{t(SITE_CREDIT)}</p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Link to="/library" className={footerLink} data-testid="footer-link" data-key="library">
            {t`Browse the library`}
          </Link>
          <Link to="/" className={footerLink} data-testid="footer-link" data-key="about">
            {t`About Folio`}
          </Link>
          <Link to="/privacy" className={footerLink} data-testid="footer-link" data-key="privacy">
            {t`Privacy`}
          </Link>
          <Link to="/terms" className={footerLink} data-testid="footer-link" data-key="terms">
            {t`Terms`}
          </Link>
          <Link to="/copyright" className={footerLink} data-testid="footer-link" data-key="copyright">
            {t`Copyright`}
          </Link>
          <Link to="/credits" className={footerLink} data-testid="footer-link" data-key="credits">
            {t`Credits`}
          </Link>
          {signedIn && (
            <Link
              to="/account"
              hash="language"
              className={`${footerLink} inline-flex items-center gap-1.5`}
              data-testid="footer-link"
              data-key="language"
              aria-label={t`Language: ${language}`}
            >
              <Globe className="size-4" aria-hidden />
              <span lang={i18n.locale}>{language}</span>
            </Link>
          )}
          {sourceUrl && (
            <a href={sourceUrl} rel="noopener" className={footerLink} data-testid="footer-link" data-key="source">
              {t`Source code`}
            </a>
          )}
        </div>
      </div>
    </footer>
  )
}
