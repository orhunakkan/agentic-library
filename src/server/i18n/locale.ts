import '@tanstack/react-start/server-only'
import type { I18n } from '@lingui/core'
import { loadMessages, pageI18n, readerLocales } from '../../shared/i18n/catalogs.ts'
import { pickLocale } from '../../shared/i18n/locales.ts'
import { can } from '../../shared/permissions.ts'
import { sessionForRequest, type Viewer } from '../auth.ts'
import { getConfig, type SiteContact } from '../config.ts'
import type { Role } from '../users.ts'

/**
 * The locales `role` may see and choose: those with a catalogue, with the pseudo-locale only for a role that may
 * preview locales, or for anyone on the dev server (`pnpm dev`), where a developer checks their own screens.
 */
export const choosableLocales = (role: Role | null): string[] =>
  readerLocales({
    pseudo: import.meta.env.MODE === 'development' || (role !== null && can(role, 'locales.preview')),
  })

/**
 * Where a reader reports a mistake in a translation: a new translation issue on the code's repository when SOURCE_URL
 * is on GitHub, otherwise the site's contact, by email or its own page; null with neither.
 */
export function reportHref(sourceUrl: string | null, siteContact: SiteContact | null): string | null {
  const url = sourceUrl ? URL.parse(sourceUrl) : null
  const [owner, name] = url?.pathname.split('/').filter(Boolean) ?? []
  const repo = name?.replace(/\.git$/, '')
  if ((url?.hostname === 'github.com' || url?.hostname === 'www.github.com') && owner && repo)
    return `https://github.com/${owner}/${repo}/issues/new?template=translation.yml`
  if (siteContact?.kind === 'email') return `mailto:${siteContact.value}`
  return siteContact?.value ?? null
}

/**
 * An account as far as its language goes: its saved choice, if any, and its role, which may allow the pseudo-locale.
 */
export type LocaleAccount = { locale: string | null; role: Role } | null

/** The locale for `request` from `account`'s choice, then the request's Accept-Language, then English. */
const localeFor = (request: Request, account: LocaleAccount): string =>
  pickLocale({
    account: account?.locale ?? null,
    acceptLanguage: request.headers.get('accept-language'),
    available: choosableLocales(account?.role ?? null),
  })

/**
 * The i18n instance for text the server writes for `request` outside a page, such as a download's error or an email,
 * in the locale a page for the same request and account would be shown in, with its catalogue loaded. `account` is
 * the signed-in session, or null.
 */
export async function i18nFor(request: Request, account: LocaleAccount): Promise<I18n> {
  const locale = localeFor(request, account)
  await loadMessages(locale)
  return pageI18n({ locale })
}

/**
 * What every page needs before it renders: who is signed in, the locale to show it in (from the account's choice, then
 * the request's Accept-Language, then English), and the site's origin for absolute canonical links. The origin is left
 * undefined while prerendering `/_shell.html` so localhost is never baked into the static offline shell.
 */
export async function rootContextFor(
  request: Request,
): Promise<{ viewer: Viewer | null; locale: string; appOrigin: string | undefined }> {
  /** The session's lookup reads the account's language too, so a page asks the database once. */
  const session = await sessionForRequest(request)
  return {
    viewer: session && { username: session.username, role: session.role },
    locale: localeFor(request, session),
    appOrigin: process.env.TSS_PRERENDERING === 'true' ? undefined : getConfig().appOrigin,
  }
}
