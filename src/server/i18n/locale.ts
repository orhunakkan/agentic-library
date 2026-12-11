import '@tanstack/react-start/server-only'
import { readerLocales } from '../../shared/i18n/catalogs.ts'
import { pickLocale } from '../../shared/i18n/locales.ts'
import { can } from '../../shared/permissions.ts'
import { sessionForRequest, type Viewer } from '../auth.ts'
import { getDb } from '../db.ts'
import { getUserLocale, type Role } from '../users.ts'

/**
 * The locales `role` may see and choose: those with a catalogue, with the pseudo-locale only for a role that may
 * preview locales, or for anyone on the dev server (`pnpm dev`), where a developer checks their own screens.
 */
export const choosableLocales = (role: Role | null): string[] =>
  readerLocales({
    pseudo: import.meta.env.MODE === 'development' || (role !== null && can(role, 'locales.preview')),
  })

/**
 * What every page needs before it renders: who is signed in, and the locale to show it in, from the account's choice,
 * then the request's Accept-Language, then English. The root route asks for it on the server and on each navigation.
 */
export async function rootContextFor(request: Request): Promise<{ viewer: Viewer | null; locale: string }> {
  const session = await sessionForRequest(request)
  const account = session ? await getUserLocale(getDb(), session.userId) : null
  return {
    viewer: session && { username: session.username, role: session.role },
    locale: pickLocale({
      account,
      acceptLanguage: request.headers.get('accept-language'),
      available: choosableLocales(session?.role ?? null),
    }),
  }
}
