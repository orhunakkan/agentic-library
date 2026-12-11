import { describe, expect, it } from 'vitest'
import {
  ambiguousText,
  DEVICE_CREDIT_TEXT,
  DEVICE_FAILED,
  DEVICE_PRIVACY_TEXT,
  deviceDownloadText,
  deviceUnavailableText,
  downloadingText,
  explainUsesText,
  keyChoiceText,
  languageName,
  NO_ENTRY_HINT,
  NO_KEY_DEVICE_TEXT,
  type Notice,
  noArticleText,
  noEntryText,
  noKeyText,
  otherLanguageText,
  SIGNED_OUT_TEXT,
  translatedByText,
  translateNotice,
  translateOptionsIn,
  translatePrivacyText,
  wordNotice,
} from '~/client/features/lookup/lookup-messages'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')
/** A notice with its text in English, as the card shows it. */
const inEnglish = ({ text, retry }: Notice) => ({ text: english._(text), retry })

const AT = new Date(2026, 10, 9, 14, 5)

describe('translating on this device', () => {
  it('names the two ways to translate, the reader’s with its model', () => {
    expect(english._(keyChoiceText('Claude Opus 5.5', 'anthropic'))).toBe('Your key (Claude Opus 5.5)')
    expect(english._(keyChoiceText('GPT-6 Luna', 'openai'))).toBe('Your key (GPT-6 Luna)')
    expect(english._(keyChoiceText('llama-4-scout', 'compatible'))).toBe('Your endpoint (llama-4-scout)')
  })

  it('says the device needs no key, keeps the text, and credits the browser', () => {
    expect(english._(NO_KEY_DEVICE_TEXT)).toBe('Or translate on this device, without a key.')
    expect(english._(DEVICE_PRIVACY_TEXT)).toBe('The text is translated on this device. It isn’t sent anywhere.')
    expect(english._(DEVICE_CREDIT_TEXT)).toBe('Translated on this device by your browser.')
    expect(inEnglish(DEVICE_FAILED)).toEqual({ text: 'Your browser couldn’t translate that.', retry: true })
    expect(english._(deviceUnavailableText(languageName('fr'), languageName('zh-Hans')))).toBe(
      'Your browser can’t translate French into Simplified Chinese on this device.',
    )
  })

  it('says a model must be downloaded once, then how much of it has come, in whole percent', () => {
    expect(english._(deviceDownloadText(languageName('zh-Hant')))).toBe(
      'Your browser needs to download its Traditional Chinese translation model once.',
    )
    expect(english._(downloadingText(0))).toBe('Downloading… 0%')
    expect(english._(downloadingText(0.404))).toBe('Downloading… 40%')
    expect(english._(downloadingText(1))).toBe('Downloading… 100%')
    expect(english._(downloadingText(1.2))).toBe('Downloading… 100%')
  })
})

describe('the card without an answer', () => {
  it('says why when signed out or without a key', () => {
    expect(english._(SIGNED_OUT_TEXT)).toBe('Sign in to look up words and translate passages.')
    expect(english._(noKeyText())).toBe('Translating uses your own Anthropic key.')
    expect(english._(noKeyText('openai'))).toBe('Translating uses your own OpenAI key.')
  })

  it('says there is no entry, no article or several meanings', () => {
    expect(english._(noEntryText('Bingley'))).toBe('Wiktionary has no entry for “Bingley”.')
    expect(english._(NO_ENTRY_HINT)).toBe('Try the Wikipedia tab or Explain in context.')
    expect(english._(noArticleText('Bingley'))).toBe('Wikipedia has no article called “Bingley”.')
    expect(english._(ambiguousText('Netherfield'))).toBe('“Netherfield” can mean several things on Wikipedia.')
    expect(english._(otherLanguageText('English', 'French'))).toBe('No English entry. From the French entries:')
  })

  it('names the provider that gets the text and translates it', () => {
    expect(english._(translatedByText('Claude Haiku 5.5', 'anthropic'))).toBe(
      'Translated by Claude Haiku 5.5 with your Anthropic key.',
    )
    expect(english._(translatedByText('GPT-6 Luna', 'openai'))).toBe('Translated by GPT-6 Luna with your OpenAI key.')
    expect(english._(translatePrivacyText('anthropic'))).toBe(
      'The text and the sentence around it go to Anthropic with your key. The book doesn’t.',
    )
    expect(english._(translatePrivacyText('openai'))).toBe(
      'The text and the sentence around it go to OpenAI with your key. The book doesn’t.',
    )
    expect(english._(explainUsesText('anthropic'))).toBe('Uses Ask with your Anthropic key.')
    expect(english._(explainUsesText('openai'))).toBe('Uses Ask with your OpenAI key.')
  })

  it('names the reader’s own endpoint, and no key, when it translates', () => {
    expect(english._(noKeyText('compatible'))).toBe('Translating uses your own endpoint. Save it on the API keys page.')
    expect(english._(translatedByText('llama3.3', 'compatible'))).toBe('Translated by llama3.3 on your endpoint.')
    expect(english._(translatePrivacyText('compatible'))).toBe(
      'The text and the sentence around it go to your endpoint. The book doesn’t.',
    )
    expect(english._(explainUsesText('compatible'))).toBe('Uses Ask with your endpoint.')
  })
})

describe('wordNotice', () => {
  it('names the source when it is busy or out of reach, with Retry', () => {
    expect(inEnglish(wordNotice('dictionary', 'busy'))).toEqual({
      text: 'Wiktionary is busy. Try again in a moment.',
      retry: true,
    })
    expect(inEnglish(wordNotice('wikipedia', 'busy'))).toEqual({
      text: 'Wikipedia is busy. Try again in a moment.',
      retry: true,
    })
    for (const problem of ['unavailable', 'network', 'failed'] as const) {
      expect(inEnglish(wordNotice('dictionary', problem))).toEqual({ text: 'Couldn’t reach Wiktionary.', retry: true })
      expect(inEnglish(wordNotice('wikipedia', problem))).toEqual({ text: 'Couldn’t reach Wikipedia.', retry: true })
    }
  })

  it('gives the hourly limit with when it lifts, and a removed book, without Retry', () => {
    expect(inEnglish(wordNotice('dictionary', 'rate', AT))).toEqual({
      text: 'You’ve looked up 300 words this hour. Try again at 14:05.',
      retry: false,
    })
    expect(inEnglish(wordNotice('dictionary', 'rate'))).toEqual({
      text: 'You’ve looked up 300 words this hour. Try again later.',
      retry: false,
    })
    expect(inEnglish(wordNotice('wikipedia', 'not_found'))).toEqual({
      text: 'This book is no longer available.',
      retry: false,
    })
  })
})

describe('translateNotice', () => {
  it('words each failure, with Retry only where trying again can help', () => {
    expect(inEnglish(translateNotice('rate', AT))).toEqual({
      text: 'You’ve translated 120 times this hour. Try again at 14:05.',
      retry: false,
    })
    expect(inEnglish(translateNotice('rate'))).toEqual({
      text: 'You’ve translated 120 times this hour. Try again later.',
      retry: false,
    })
    expect(inEnglish(translateNotice('not_found'))).toEqual({ text: 'This book is no longer available.', retry: false })
    expect(inEnglish(translateNotice('billing'))).toEqual({
      text: 'Your Anthropic account needs credit.',
      retry: false,
    })
    expect(inEnglish(translateNotice('busy'))).toEqual({
      text: 'Anthropic is busy. Try again in a moment.',
      retry: true,
    })
    expect(inEnglish(translateNotice('refused'))).toEqual({ text: 'Claude didn’t translate this.', retry: false })
    expect(inEnglish(translateNotice('network'))).toEqual({ text: 'Couldn’t translate that.', retry: true })
    expect(inEnglish(translateNotice('failed'))).toEqual({ text: 'Couldn’t translate that.', retry: true })
  })

  it('names OpenAI and GPT when the translation went to OpenAI', () => {
    expect(inEnglish(translateNotice('billing', undefined, 'openai'))).toEqual({
      text: 'Your OpenAI account needs credit.',
      retry: false,
    })
    expect(inEnglish(translateNotice('busy', undefined, 'openai'))).toEqual({
      text: 'OpenAI is busy. Try again in a moment.',
      retry: true,
    })
    expect(inEnglish(translateNotice('refused', undefined, 'openai'))).toEqual({
      text: 'GPT didn’t translate this.',
      retry: false,
    })
    expect(inEnglish(translateNotice('failed', undefined, 'openai'))).toEqual({
      text: 'Couldn’t translate that.',
      retry: true,
    })
  })

  it('words the endpoint’s failures, and says when Folio couldn’t reach it', () => {
    expect(inEnglish(translateNotice('unreachable', undefined, 'compatible'))).toEqual({
      text: 'Folio couldn’t reach your endpoint. Check that it’s running.',
      retry: true,
    })
    expect(inEnglish(translateNotice('billing', undefined, 'compatible'))).toEqual({
      text: 'Your endpoint’s account needs credit.',
      retry: false,
    })
    expect(inEnglish(translateNotice('busy', undefined, 'compatible'))).toEqual({
      text: 'Your endpoint is busy. Try again in a moment.',
      retry: true,
    })
    expect(inEnglish(translateNotice('refused', undefined, 'compatible'))).toEqual({
      text: 'Your model didn’t translate this.',
      retry: false,
    })
  })
})

describe('languages', () => {
  it('names a language in the page’s locale, English by default', () => {
    expect(languageName('de')).toBe('German')
    expect(languageName('de', 'en')).toBe('German')
    expect(languageName('de', 'fr')).toBe('allemand')
  })

  it('offers each language in the page’s locale and its own, in the page’s order', () => {
    const english = translateOptionsIn()
    expect(english[0]).toEqual({ code: 'ar', label: 'Arabic · العربية' })
    expect(english.find((option) => option.code === 'en')?.label).toBe('English')
    expect(translateOptionsIn('fr').find((option) => option.code === 'de')?.label).toBe('allemand · Deutsch')
    expect(translateOptionsIn('fr').find((option) => option.code === 'fr')?.label).toBe('français')
  })
})

describe('in another locale', () => {
  it('writes the time to try again and the download’s percentage as the page’s locale does', () => {
    expect(english._(translateNotice('rate', AT, 'anthropic', 'en').text)).toContain('14:05')
    expect(english._(wordNotice('dictionary', 'rate', AT, 'en-US').text)).toBe(
      'You’ve looked up 300 words this hour. Try again at 02:05 PM.',
    )
    expect(english._(downloadingText(0.404, 'fr'))).toBe('Downloading… 40\u00a0%')
  })

  it('leaves no English in the pseudo-locale but the names of sources, providers and models', () => {
    const kept = ['Wiktionary', 'Wikipedia', 'Anthropic', 'OpenAI', 'Claude', 'GPT', 'Folio', 'German', 'French']
    const texts = [
      SIGNED_OUT_TEXT,
      NO_KEY_DEVICE_TEXT,
      DEVICE_PRIVACY_TEXT,
      DEVICE_CREDIT_TEXT,
      NO_ENTRY_HINT,
      DEVICE_FAILED.text,
      ...(['anthropic', 'openai', 'compatible'] as const).flatMap((provider) => [
        noKeyText(provider),
        translatedByText('Ĉĺàúđé', provider),
        translatePrivacyText(provider),
        keyChoiceText('Ĉĺàúđé', provider),
        explainUsesText(provider),
        ...(['rate', 'not_found', 'billing', 'busy', 'refused', 'unreachable', 'failed'] as const).flatMap(
          (problem) => [
            translateNotice(problem, AT, provider).text,
            translateNotice(problem, undefined, provider).text,
          ],
        ),
      ]),
      deviceDownloadText(languageName('de')),
      deviceUnavailableText(languageName('fr'), languageName('de')),
      downloadingText(0.4),
      noEntryText('ŵóŕđ'),
      noArticleText('ŵóŕđ'),
      ambiguousText('ŵóŕđ'),
      otherLanguageText(languageName('de'), 'Ƒŕéńçĥ'),
      ...(['dictionary', 'wikipedia'] as const).flatMap((source) =>
        (['rate', 'not_found', 'busy', 'unavailable', 'network', 'failed'] as const).map(
          (problem) => wordNotice(source, problem, AT).text,
        ),
      ),
    ]
    expect(
      untranslatedWords(
        texts.map((text) => pseudo._(text)),
        kept,
      ),
    ).toEqual([])
  })
})
