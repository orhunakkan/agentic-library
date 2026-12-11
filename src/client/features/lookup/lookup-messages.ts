import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'
import { AI_PROVIDERS, type AiProvider, providerName } from '~/shared/lib/ai-models'
import type { WordSource } from '~/shared/lookup/contract'
import { TRANSLATE_LANGUAGES, type TranslateLanguage } from '~/shared/lookup/languages'
import type { TranslateProblem, WordProblem } from './lookup-client'

export const SOURCE_NAME: Record<WordSource, string> = { dictionary: 'Wiktionary', wikipedia: 'Wikipedia' }

export const SIGNED_OUT_TEXT = msg`Sign in to look up words and translate passages.`

/** A language's name in the page's locale, as the browser's own list of names gives it. */
export function languageName(code: string, locale: string = SOURCE_LOCALE): string {
  return new Intl.DisplayNames([intlLocale(locale)], { type: 'language' }).of(code) ?? code
}

/**
 * The languages to translate into, each named in the page's locale and, where it differs, in its own, as in
 * “German · Deutsch”, in the page's alphabetical order.
 */
export function translateOptionsIn(locale: string = SOURCE_LOCALE): { code: TranslateLanguage; label: string }[] {
  const label = (code: TranslateLanguage) => {
    const name = languageName(code, locale)
    let own = name
    try {
      own = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? name
    } catch {}
    return own.toLowerCase() === name.toLowerCase() ? name : `${name} · ${own}`
  }
  return TRANSLATE_LANGUAGES.map((code) => ({ code, label: label(code) })).sort((a, b) =>
    a.label.localeCompare(b.label, intlLocale(locale)),
  )
}

export function noKeyText(provider: AiProvider = 'anthropic'): MessageDescriptor {
  if (provider === 'compatible') return msg`Translating uses your own endpoint. Save it on the API keys page.`
  const name = providerName(provider)
  return msg`Translating uses your own ${name} key.`
}

export function translatedByText(model: string, provider: AiProvider): MessageDescriptor {
  if (provider === 'compatible') return msg`Translated by ${model} on your endpoint.`
  const name = providerName(provider)
  return msg`Translated by ${model} with your ${name} key.`
}

/** Where the reader's text goes: a provider with their key, or their own endpoint, which may need no key. */
export function translatePrivacyText(provider: AiProvider): MessageDescriptor {
  if (provider === 'compatible') return msg`The text and the sentence around it go to your endpoint. The book doesn’t.`
  const name = providerName(provider)
  return msg`The text and the sentence around it go to ${name} with your key. The book doesn’t.`
}

/** The reader's own way to translate, as the choice beside "This device" names it. */
export const keyChoiceText = (model: string, provider: AiProvider): MessageDescriptor =>
  provider === 'compatible' ? msg`Your endpoint (${model})` : msg`Your key (${model})`

export const NO_KEY_DEVICE_TEXT = msg`Or translate on this device, without a key.`
export const DEVICE_PRIVACY_TEXT = msg`The text is translated on this device. It isn’t sent anywhere.`
export const DEVICE_CREDIT_TEXT = msg`Translated on this device by your browser.`

/** `language` is the language's name, as `languageName` gives it. */
export const deviceDownloadText = (language: string): MessageDescriptor =>
  msg`Your browser needs to download its ${language} translation model once.`

/** `from` and `to` are the languages' names, as `languageName` gives them. */
export const deviceUnavailableText = (from: string, to: string): MessageDescriptor =>
  msg`Your browser can’t translate ${from} into ${to} on this device.`

/** How much of the device's model has come, in whole percent, written as the page's locale writes a percentage. */
export function downloadingText(loaded: number, locale: string = SOURCE_LOCALE): MessageDescriptor {
  const percent = new Intl.NumberFormat(intlLocale(locale), { style: 'percent', maximumFractionDigits: 0 }).format(
    Math.min(loaded, 1),
  )
  return msg`Downloading… ${percent}`
}

export function explainUsesText(provider: AiProvider): MessageDescriptor {
  if (provider === 'compatible') return msg`Uses Ask with your endpoint.`
  const name = providerName(provider)
  return msg`Uses Ask with your ${name} key.`
}

export const noEntryText = (term: string): MessageDescriptor => msg`Wiktionary has no entry for “${term}”.`
export const NO_ENTRY_HINT = msg`Try the Wikipedia tab or Explain in context.`
export const noArticleText = (term: string): MessageDescriptor => msg`Wikipedia has no article called “${term}”.`
export const ambiguousText = (title: string): MessageDescriptor => msg`“${title}” can mean several things on Wikipedia.`

/** `bookLanguage` and `entryLanguage` are languages' names. */
export const otherLanguageText = (bookLanguage: string, entryLanguage: string): MessageDescriptor =>
  msg`No ${bookLanguage} entry. From the ${entryLanguage} entries:`

export interface Notice {
  text: MessageDescriptor
  retry: boolean
}

/** A time to try again, as a 24-hour clock time in the page's locale, such as 14:05, in the device's own zone. */
const clockTime = (at: Date, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { hour: '2-digit', minute: '2-digit' }).format(at)

export const DEVICE_FAILED: Notice = { text: msg`Your browser couldn’t translate that.`, retry: true }

const NOT_FOUND: Notice = { text: msg`This book is no longer available.`, retry: false }

export function wordNotice(
  source: WordSource,
  problem: Exclude<WordProblem, 'signed_out'>,
  retryAt?: Date,
  locale: string = SOURCE_LOCALE,
): Notice {
  if (problem === 'not_found') return NOT_FOUND
  if (problem === 'rate') {
    if (!retryAt) return { text: msg`You’ve looked up 300 words this hour. Try again later.`, retry: false }
    const time = clockTime(retryAt, locale)
    return { text: msg`You’ve looked up 300 words this hour. Try again at ${time}.`, retry: false }
  }
  const name = SOURCE_NAME[source]
  if (problem === 'busy') return { text: msg`${name} is busy. Try again in a moment.`, retry: true }
  return { text: msg`Couldn’t reach ${name}.`, retry: true }
}

/** The provider's own trouble: its account, its load, or its model turning the text down. */
function providerNotice(problem: 'billing' | 'busy' | 'refused', provider: AiProvider): Notice {
  if (provider === 'compatible') {
    if (problem === 'billing') return { text: msg`Your endpoint’s account needs credit.`, retry: false }
    if (problem === 'busy') return { text: msg`Your endpoint is busy. Try again in a moment.`, retry: true }
    return { text: msg`Your model didn’t translate this.`, retry: false }
  }
  const name = providerName(provider)
  const { family } = AI_PROVIDERS[provider]
  if (problem === 'billing') return { text: msg`Your ${name} account needs credit.`, retry: false }
  if (problem === 'busy') return { text: msg`${name} is busy. Try again in a moment.`, retry: true }
  return { text: msg`${family} didn’t translate this.`, retry: false }
}

export function translateNotice(
  problem: Exclude<TranslateProblem, 'signed_out' | 'no_key' | 'key_rejected'>,
  retryAt?: Date,
  provider: AiProvider = 'anthropic',
  locale: string = SOURCE_LOCALE,
): Notice {
  switch (problem) {
    case 'not_found':
      return NOT_FOUND
    case 'rate': {
      if (!retryAt) return { text: msg`You’ve translated 120 times this hour. Try again later.`, retry: false }
      const time = clockTime(retryAt, locale)
      return { text: msg`You’ve translated 120 times this hour. Try again at ${time}.`, retry: false }
    }
    case 'billing':
    case 'busy':
    case 'refused':
      return providerNotice(problem, provider)
    case 'unreachable':
      return { text: msg`Folio couldn’t reach your endpoint. Check that it’s running.`, retry: true }
    default:
      return { text: msg`Couldn’t translate that.`, retry: true }
  }
}
