import { timeOfDay } from '~/client/lib/format'
import { AI_PROVIDERS, type AiProvider, providerName } from '~/shared/lib/ai-models'
import type { WordSource } from '~/shared/lookup/contract'
import { englishName } from '~/shared/lookup/languages'
import type { TranslateProblem, WordProblem } from './lookup-client'

export const SOURCE_NAME: Record<WordSource, string> = { dictionary: 'Wiktionary', wikipedia: 'Wikipedia' }

export const SIGNED_OUT_TEXT = 'Sign in to look up words and translate passages.'

/** Where the reader's text goes: a provider with their key, or their own endpoint, which may need no key. */
const withYourKey = (provider: AiProvider) =>
  provider === 'compatible' ? 'your endpoint' : `${providerName(provider)} with your key`

export const noKeyText = (provider: AiProvider = 'anthropic') =>
  provider === 'compatible'
    ? 'Translating uses your own endpoint. Save it on the API keys page.'
    : `Translating uses your own ${providerName(provider)} key.`

export const translatedByText = (model: string, provider: AiProvider) =>
  provider === 'compatible'
    ? `Translated by ${model} on your endpoint.`
    : `Translated by ${model} with your ${providerName(provider)} key.`

export const translatePrivacyText = (provider: AiProvider) =>
  `The text and the sentence around it go to ${withYourKey(provider)}. The book doesn’t.`

/** The reader's own way to translate, as the choice beside "This device" names it. */
export const keyChoiceText = (model: string, provider: AiProvider) =>
  provider === 'compatible' ? `Your endpoint (${model})` : `Your key (${model})`

export const NO_KEY_DEVICE_TEXT = 'Or translate on this device, without a key.'
export const DEVICE_PRIVACY_TEXT = 'The text is translated on this device. It isn’t sent anywhere.'
export const DEVICE_CREDIT_TEXT = 'Translated on this device by your browser.'

export const deviceDownloadText = (to: string) =>
  `Your browser needs to download its ${englishName(to)} translation model once.`

export const deviceUnavailableText = (from: string, to: string) =>
  `Your browser can’t translate ${englishName(from)} into ${englishName(to)} on this device.`

export const downloadingText = (loaded: number) => `Downloading… ${Math.round(Math.min(loaded, 1) * 100)}%`

export const explainUsesText = (provider: AiProvider) =>
  provider === 'compatible' ? 'Uses Ask with your endpoint.' : `Uses Ask with your ${providerName(provider)} key.`

/** The provider as a sentence starts with it: "Your endpoint" is the reader's, so it isn't "Your Your endpoint". */
const ownerOf = (provider: AiProvider) =>
  provider === 'compatible' ? 'Your endpoint’s' : `Your ${providerName(provider)}`

export const noEntryText = (term: string) => `Wiktionary has no entry for “${term}”.`
export const NO_ENTRY_HINT = 'Try the Wikipedia tab or Explain in context.'
export const noArticleText = (term: string) => `Wikipedia has no article called “${term}”.`
export const ambiguousText = (title: string) => `“${title}” can mean several things on Wikipedia.`

export const otherLanguageText = (bookLanguage: string, entryLanguage: string) =>
  `No ${bookLanguage} entry. From the ${entryLanguage} entries:`

export const keyRejected = (provider: AiProvider = 'anthropic') => ({
  before: `${provider === 'compatible' ? 'Your endpoint' : providerName(provider)} rejected your key. Check it on the `,
  link: 'API keys page',
  after: '.',
})

export interface Notice {
  text: string
  retry: boolean
}

function commonNotice(
  problem: WordProblem | TranslateProblem,
  retryAt: Date | undefined,
  limitText: string,
): Notice | null {
  if (problem === 'not_found') return { text: 'This book is no longer available.', retry: false }
  if (problem === 'rate')
    return {
      text: retryAt ? `${limitText} Try again at ${timeOfDay(retryAt.getTime())}.` : `${limitText} Try again later.`,
      retry: false,
    }
  return null
}

export const DEVICE_FAILED: Notice = { text: 'Your browser couldn’t translate that.', retry: true }

export function wordNotice(source: WordSource, problem: Exclude<WordProblem, 'signed_out'>, retryAt?: Date): Notice {
  const common = commonNotice(problem, retryAt, 'You’ve looked up 300 words this hour.')
  if (common) return common
  if (problem === 'busy') return { text: `${SOURCE_NAME[source]} is busy. Try again in a moment.`, retry: true }
  return { text: `Couldn’t reach ${SOURCE_NAME[source]}.`, retry: true }
}

export function translateNotice(
  problem: Exclude<TranslateProblem, 'signed_out' | 'no_key' | 'key_rejected'>,
  retryAt?: Date,
  provider: AiProvider = 'anthropic',
): Notice {
  const common = commonNotice(problem, retryAt, 'You’ve translated 120 times this hour.')
  if (common) return common
  switch (problem) {
    case 'billing':
      return { text: `${ownerOf(provider)} account needs credit.`, retry: false }
    case 'busy':
      return { text: `${providerName(provider)} is busy. Try again in a moment.`, retry: true }
    case 'unreachable':
      return { text: 'Folio couldn’t reach your endpoint. Check that it’s running.', retry: true }
    case 'refused':
      return { text: `${AI_PROVIDERS[provider].family} didn’t translate this.`, retry: false }
    default:
      return { text: 'Couldn’t translate that.', retry: true }
  }
}
