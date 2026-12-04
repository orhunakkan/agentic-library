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
  keyRejected,
  NO_ENTRY_HINT,
  NO_KEY_DEVICE_TEXT,
  noArticleText,
  noEntryText,
  noKeyText,
  otherLanguageText,
  SIGNED_OUT_TEXT,
  translatedByText,
  translateNotice,
  translatePrivacyText,
  wordNotice,
} from '~/client/features/lookup/lookup-messages'

const AT = new Date(2026, 10, 9, 14, 5)

describe('translating on this device', () => {
  it('names the two ways to translate, the reader’s with its model', () => {
    expect(keyChoiceText('Claude Opus 5.5', 'anthropic')).toBe('Your key (Claude Opus 5.5)')
    expect(keyChoiceText('GPT-6 Luna', 'openai')).toBe('Your key (GPT-6 Luna)')
    expect(keyChoiceText('llama-4-scout', 'compatible')).toBe('Your endpoint (llama-4-scout)')
  })

  it('says the device needs no key, keeps the text, and credits the browser', () => {
    expect(NO_KEY_DEVICE_TEXT).toBe('Or translate on this device, without a key.')
    expect(DEVICE_PRIVACY_TEXT).toBe('The text is translated on this device. It isn’t sent anywhere.')
    expect(DEVICE_CREDIT_TEXT).toBe('Translated on this device by your browser.')
    expect(DEVICE_FAILED).toEqual({ text: 'Your browser couldn’t translate that.', retry: true })
    expect(deviceUnavailableText('fr', 'zh-Hans')).toBe(
      'Your browser can’t translate French into Simplified Chinese on this device.',
    )
  })

  it('says a model must be downloaded once, then how much of it has come, in whole percent', () => {
    expect(deviceDownloadText('zh-Hant')).toBe(
      'Your browser needs to download its Traditional Chinese translation model once.',
    )
    expect(downloadingText(0)).toBe('Downloading… 0%')
    expect(downloadingText(0.404)).toBe('Downloading… 40%')
    expect(downloadingText(1)).toBe('Downloading… 100%')
    expect(downloadingText(1.2)).toBe('Downloading… 100%')
  })
})

describe('the card without an answer', () => {
  it('says why when signed out or without a key', () => {
    expect(SIGNED_OUT_TEXT).toBe('Sign in to look up words and translate passages.')
    expect(noKeyText()).toBe('Translating uses your own Anthropic key.')
    expect(noKeyText('openai')).toBe('Translating uses your own OpenAI key.')
  })

  it('says there is no entry, no article or several meanings', () => {
    expect(noEntryText('Bingley')).toBe('Wiktionary has no entry for “Bingley”.')
    expect(NO_ENTRY_HINT).toBe('Try the Wikipedia tab or Explain in context.')
    expect(noArticleText('Bingley')).toBe('Wikipedia has no article called “Bingley”.')
    expect(ambiguousText('Netherfield')).toBe('“Netherfield” can mean several things on Wikipedia.')
    expect(otherLanguageText('English', 'French')).toBe('No English entry. From the French entries:')
  })

  it('words a rejected key around its link, naming the provider', () => {
    const text = (k: ReturnType<typeof keyRejected>) => `${k.before}${k.link}${k.after}`
    expect(text(keyRejected())).toBe('Anthropic rejected your key. Check it on the API keys page.')
    expect(text(keyRejected('openai'))).toBe('OpenAI rejected your key. Check it on the API keys page.')
  })

  it('names the provider that gets the text and translates it', () => {
    expect(translatedByText('Claude Haiku 5.5', 'anthropic')).toBe(
      'Translated by Claude Haiku 5.5 with your Anthropic key.',
    )
    expect(translatedByText('GPT-6 Luna', 'openai')).toBe('Translated by GPT-6 Luna with your OpenAI key.')
    expect(translatePrivacyText('anthropic')).toBe(
      'The text and the sentence around it go to Anthropic with your key. The book doesn’t.',
    )
    expect(translatePrivacyText('openai')).toBe(
      'The text and the sentence around it go to OpenAI with your key. The book doesn’t.',
    )
    expect(explainUsesText('anthropic')).toBe('Uses Ask with your Anthropic key.')
    expect(explainUsesText('openai')).toBe('Uses Ask with your OpenAI key.')
  })

  it('names the reader’s own endpoint, and no key, when it translates', () => {
    expect(noKeyText('compatible')).toBe('Translating uses your own endpoint. Save it on the API keys page.')
    expect(translatedByText('llama3.3', 'compatible')).toBe('Translated by llama3.3 on your endpoint.')
    expect(translatePrivacyText('compatible')).toBe(
      'The text and the sentence around it go to your endpoint. The book doesn’t.',
    )
    expect(explainUsesText('compatible')).toBe('Uses Ask with your endpoint.')
    const rejected = keyRejected('compatible')
    expect(`${rejected.before}${rejected.link}${rejected.after}`).toBe(
      'Your endpoint rejected your key. Check it on the API keys page.',
    )
  })
})

describe('wordNotice', () => {
  it('names the source when it is busy or out of reach, with Retry', () => {
    expect(wordNotice('dictionary', 'busy')).toEqual({
      text: 'Wiktionary is busy. Try again in a moment.',
      retry: true,
    })
    expect(wordNotice('wikipedia', 'busy')).toEqual({ text: 'Wikipedia is busy. Try again in a moment.', retry: true })
    for (const problem of ['unavailable', 'network', 'failed'] as const) {
      expect(wordNotice('dictionary', problem)).toEqual({ text: 'Couldn’t reach Wiktionary.', retry: true })
      expect(wordNotice('wikipedia', problem)).toEqual({ text: 'Couldn’t reach Wikipedia.', retry: true })
    }
  })

  it('gives the hourly limit with when it lifts, and a removed book, without Retry', () => {
    expect(wordNotice('dictionary', 'rate', AT)).toEqual({
      text: 'You’ve looked up 300 words this hour. Try again at 14:05.',
      retry: false,
    })
    expect(wordNotice('dictionary', 'rate')).toEqual({
      text: 'You’ve looked up 300 words this hour. Try again later.',
      retry: false,
    })
    expect(wordNotice('wikipedia', 'not_found')).toEqual({ text: 'This book is no longer available.', retry: false })
  })
})

describe('translateNotice', () => {
  it('words each failure, with Retry only where trying again can help', () => {
    expect(translateNotice('rate', AT)).toEqual({
      text: 'You’ve translated 120 times this hour. Try again at 14:05.',
      retry: false,
    })
    expect(translateNotice('rate')).toEqual({
      text: 'You’ve translated 120 times this hour. Try again later.',
      retry: false,
    })
    expect(translateNotice('not_found')).toEqual({ text: 'This book is no longer available.', retry: false })
    expect(translateNotice('billing')).toEqual({ text: 'Your Anthropic account needs credit.', retry: false })
    expect(translateNotice('busy')).toEqual({ text: 'Anthropic is busy. Try again in a moment.', retry: true })
    expect(translateNotice('refused')).toEqual({ text: 'Claude didn’t translate this.', retry: false })
    expect(translateNotice('network')).toEqual({ text: 'Couldn’t translate that.', retry: true })
    expect(translateNotice('failed')).toEqual({ text: 'Couldn’t translate that.', retry: true })
  })

  it('names OpenAI and GPT when the translation went to OpenAI', () => {
    expect(translateNotice('billing', undefined, 'openai')).toEqual({
      text: 'Your OpenAI account needs credit.',
      retry: false,
    })
    expect(translateNotice('busy', undefined, 'openai')).toEqual({
      text: 'OpenAI is busy. Try again in a moment.',
      retry: true,
    })
    expect(translateNotice('refused', undefined, 'openai')).toEqual({
      text: 'GPT didn’t translate this.',
      retry: false,
    })
    expect(translateNotice('failed', undefined, 'openai')).toEqual({ text: 'Couldn’t translate that.', retry: true })
  })

  it('words the endpoint’s failures, and says when Folio couldn’t reach it', () => {
    expect(translateNotice('unreachable', undefined, 'compatible')).toEqual({
      text: 'Folio couldn’t reach your endpoint. Check that it’s running.',
      retry: true,
    })
    expect(translateNotice('billing', undefined, 'compatible')).toEqual({
      text: 'Your endpoint’s account needs credit.',
      retry: false,
    })
    expect(translateNotice('busy', undefined, 'compatible')).toEqual({
      text: 'Your endpoint is busy. Try again in a moment.',
      retry: true,
    })
    expect(translateNotice('refused', undefined, 'compatible')).toEqual({
      text: 'Your model didn’t translate this.',
      retry: false,
    })
  })
})
