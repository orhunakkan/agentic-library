import type { I18n } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { AiReport } from '../../shared/ai-reports/contract.ts'
import { formatDate, formatList } from '../../shared/i18n/intl-format.ts'
import { SOURCE_LOCALE } from '../../shared/i18n/locales.ts'

/**
 * The emails Folio sends, in the language of the account they go to, or of the request that asked for them: each
 * function takes that language's i18n. Each paragraph is one message, so a translator sees it whole; names, links and
 * addresses go in as they are.
 */

export type MailKind =
  | 'confirm'
  | 'reset'
  | 'password-reset'
  | 'address-changed'
  | 'signup'
  | 'passkey-added'
  | 'ai-report'

export interface Message {
  kind: MailKind
  subject: string
  text: string
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/**
 * A moment in UTC, as a sentence of the email says it: “6 November 2026 at 14:32 UTC” in English, which keeps the
 * form it has always had, and the language's own long date and time elsewhere.
 */
export function mailDate(i18n: I18n, at: Date): string {
  if (i18n.locale !== SOURCE_LOCALE)
    return formatDate(i18n.locale, at, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
      timeZoneName: 'short',
    })
  const time = `${String(at.getUTCHours()).padStart(2, '0')}:${String(at.getUTCMinutes()).padStart(2, '0')}`
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()} at ${time} UTC`
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  return `${local.length > 1 ? local[0] : ''}…@${domain}`
}

const signOff = (origin: string) => `— Folio, ${origin}`

const hello = (i18n: I18n, username: string) => i18n._(msg`Hello ${username},`)

export function confirmMessage(
  i18n: I18n,
  { email, link, origin }: { email: string; link: string; origin: string },
): Message {
  return {
    kind: 'confirm',
    subject: i18n._(msg`Confirm your email address for Folio`),
    text: [
      i18n._(msg`Hello,`),
      i18n._(msg`Open this link to confirm ${email} as the email address of your Folio account:`),
      link,
      i18n._(
        msg`It works for 24 hours, and only while you’re signed in to the account that asked. Until then Folio won’t use this address. If you didn’t ask for this, ignore this email.`,
      ),
      signOff(origin),
    ].join('\n\n'),
  }
}

export function resetMessage(
  i18n: I18n,
  { username, link, origin }: { username: string; link: string; origin: string },
): Message {
  return {
    kind: 'reset',
    subject: i18n._(msg`Reset your Folio password`),
    text: [
      hello(i18n, username),
      i18n._(
        msg`Someone asked to reset the password of the Folio account “${username}”. To choose a new one, open this link:`,
      ),
      link,
      i18n._(
        msg`It works once, for 30 minutes. Changing the password signs the account out everywhere. If it wasn’t you, ignore this email: your password stays as it is.`,
      ),
      signOff(origin),
    ].join('\n\n'),
  }
}

export function passwordResetNotice(
  i18n: I18n,
  { username, at, origin }: { username: string; at: Date; origin: string },
): Message {
  const when = mailDate(i18n, at)
  return {
    kind: 'password-reset',
    subject: i18n._(msg`Your Folio password was reset`),
    text: [
      hello(i18n, username),
      i18n._(
        msg`The password of the Folio account “${username}” was reset on ${when}, from a link sent to this address. If it wasn’t you, tell the site’s owner.`,
      ),
      signOff(origin),
    ].join('\n\n'),
  }
}

export function addressChangedNotice(
  i18n: I18n,
  { username, newEmail, at, origin }: { username: string; newEmail: string; at: Date; origin: string },
): Message {
  const masked = maskEmail(newEmail)
  const when = mailDate(i18n, at)
  return {
    kind: 'address-changed',
    subject: i18n._(msg`Your Folio email address was changed`),
    text: [
      hello(i18n, username),
      i18n._(
        msg`The email address of the Folio account “${username}” was changed from this address to ${masked} on ${when}. Folio won’t send mail here any more. If it wasn’t you, tell the site’s owner.`,
      ),
      signOff(origin),
    ].join('\n\n'),
  }
}

export function passkeyAddedNotice(
  i18n: I18n,
  { username, name, at, origin }: { username: string; name: string; at: Date; origin: string },
): Message {
  const when = mailDate(i18n, at)
  return {
    kind: 'passkey-added',
    subject: i18n._(msg`A passkey was added to your Folio account`),
    text: [
      hello(i18n, username),
      i18n._(
        msg`A passkey named “${name}” was added to your Folio account “${username}” on ${when}. If this wasn’t you, sign in, remove it under Account → Passkeys, and change your password.`,
      ),
      signOff(origin),
    ].join('\n\n'),
  }
}

/** Account names in quotation marks, joined as the language joins a list: “ann”, “bob” and “cy”. */
function quotedList(i18n: I18n, names: readonly string[]): string {
  const quoted = names.map((name) =>
    i18n._(msg({ message: `“${name}”`, comment: 'An account’s name in an email, in the language’s quotation marks.' })),
  )
  return formatList(i18n.locale, quoted, { type: 'conjunction' })
}

export function signupMessage(
  i18n: I18n,
  { link, origin, existing }: { link: string; origin: string; existing: readonly string[] },
): Message {
  const accounts = quotedList(i18n, existing)
  const forgot = `${origin}/forgot-password`
  const count = existing.length
  const shared =
    count === 0
      ? []
      : [
          i18n._(
            msg`${plural(count, {
              one: `This address already belongs to the Folio account ${accounts}. To get back into it, reset its password: ${forgot}`,
              other: `This address already belongs to the Folio accounts ${accounts}. To get back into one, reset its password: ${forgot}`,
            })}`,
          ),
        ]
  return {
    kind: 'signup',
    subject: i18n._(msg`Finish signing up for Folio`),
    text: [
      i18n._(msg`Hello,`),
      i18n._(
        msg`Someone asked to create a Folio account with this address. To choose a username and password, open this link:`,
      ),
      link,
      i18n._(msg`It works once, for 24 hours. If you didn’t ask for this, ignore this email: no account is made.`),
      ...shared,
      signOff(origin),
    ].join('\n\n'),
  }
}

/**
 * A reader's report of an answer AI wrote, for the people who run the site. Unlike the others it isn't written to a
 * reader, so it is always in English. `model` is the one the reader has chosen now, which may not be the answer's.
 */
export function aiReportMessage({
  surface,
  reason,
  answer,
  comment,
  model,
  origin,
}: AiReport & { model: string | null; origin: string }): Message {
  return {
    kind: 'ai-report',
    subject: `Folio: an AI answer was reported (${reason})`,
    text: [
      'A reader reported an answer that AI wrote.',
      [`Reason: ${reason}`, `Where: ${surface}`, `The reader’s model: ${model ?? 'none'}`].join('\n'),
      `Comment:\n${comment ?? 'None'}`,
      `Answer:\n${answer}`,
      signOff(origin),
    ].join('\n\n'),
  }
}
