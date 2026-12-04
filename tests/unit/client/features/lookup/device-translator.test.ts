import { describe, expect, it, vi } from 'vitest'
import {
  deviceAvailability,
  deviceTranslatorSupported,
  translateOnDevice,
} from '~/client/features/lookup/device-translator'
import { pairParagraphs } from '~/client/features/lookup/paragraphs'

interface CreateOptions {
  sourceLanguage: string
  targetLanguage: string
  monitor?: (monitor: EventTarget) => void
}

/**
 * A stand-in for the browser's built-in Translator: `availability` answers `answer`, and `create` makes a translator
 * that marks each text with its pair, after firing the given download progress at the monitor.
 */
function fakeTranslator({
  answer = 'available',
  progress = [],
  translate = async (text: string, options: CreateOptions) => `[${options.targetLanguage}] ${text}`,
}: {
  answer?: unknown
  progress?: number[]
  translate?: (text: string, options: CreateOptions, signal?: AbortSignal) => Promise<string>
} = {}) {
  const create = vi.fn(async (options: CreateOptions) => {
    const monitor = new EventTarget()
    options.monitor?.(monitor)
    for (const loaded of progress) monitor.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded }))
    return {
      translate: vi.fn((text: string, { signal }: { signal?: AbortSignal } = {}) => translate(text, options, signal)),
    }
  })
  const availability = vi.fn(async (_options: { sourceLanguage: string; targetLanguage: string }) => answer)
  return { env: { Translator: { availability, create } }, create, availability }
}

describe('deviceTranslatorSupported', () => {
  it('is true only where the browser has a Translator with availability and create', () => {
    expect(deviceTranslatorSupported(fakeTranslator().env)).toBe(true)
    expect(deviceTranslatorSupported({})).toBe(false)
    expect(deviceTranslatorSupported({ Translator: null })).toBe(false)
    expect(deviceTranslatorSupported({ Translator: { availability: () => 'available' } })).toBe(false)
    expect(deviceTranslatorSupported({ Translator: 'yes' })).toBe(false)
  })
})

describe('deviceAvailability', () => {
  it('passes the pair on as it is and answers what the browser says', async () => {
    for (const answer of ['unavailable', 'downloadable', 'downloading', 'available'] as const) {
      const fake = fakeTranslator({ answer })
      expect(await deviceAvailability('fr', 'zh-Hans', fake.env)).toBe(answer)
      expect(fake.availability).toHaveBeenCalledWith({ sourceLanguage: 'fr', targetLanguage: 'zh-Hans' })
    }
  })

  it('takes anything else, a throw or no Translator as unavailable', async () => {
    expect(await deviceAvailability('fr', 'de', fakeTranslator({ answer: null }).env)).toBe('unavailable')
    expect(await deviceAvailability('fr', 'de', fakeTranslator({ answer: 'readily' }).env)).toBe('unavailable')
    const throwing = { Translator: { availability: () => Promise.reject(new Error('no')), create: () => null } }
    expect(await deviceAvailability('fr', 'de', throwing)).toBe('unavailable')
    const synchronousThrow = {
      Translator: {
        availability: () => {
          throw new TypeError('bad tag')
        },
        create: () => null,
      },
    }
    expect(await deviceAvailability('fr', 'de', synchronousThrow)).toBe('unavailable')
    expect(await deviceAvailability('fr', 'de', {})).toBe('unavailable')
  })
})

describe('translateOnDevice', () => {
  it('translates with the book’s language as the source', async () => {
    const fake = fakeTranslator()
    expect(await translateOnDevice({ text: 'Bonjour', from: 'fr', to: 'de' }, fake.env)).toEqual({
      ok: true,
      translation: '[de] Bonjour',
    })
    expect(fake.create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'fr', targetLanguage: 'de' }))
  })

  it('creates one translator per pair and keeps it', async () => {
    const fake = fakeTranslator()
    await translateOnDevice({ text: 'un', from: 'fr', to: 'de' }, fake.env)
    await translateOnDevice({ text: 'deux', from: 'fr', to: 'de' }, fake.env)
    await translateOnDevice({ text: 'trois', from: 'fr', to: 'en' }, fake.env)
    expect(fake.create).toHaveBeenCalledTimes(2)
  })

  it('makes a new translator for a pair whose first one failed to be made', async () => {
    const fake = fakeTranslator()
    fake.create.mockRejectedValueOnce(new DOMException('Not allowed', 'NotAllowedError'))
    expect(await translateOnDevice({ text: 'un', from: 'fr', to: 'de' }, fake.env)).toEqual({
      ok: false,
      problem: 'failed',
    })
    expect(await translateOnDevice({ text: 'un', from: 'fr', to: 'de' }, fake.env)).toMatchObject({ ok: true })
    expect(fake.create).toHaveBeenCalledTimes(2)
  })

  it('reports the model’s download progress as a fraction', async () => {
    const fake = fakeTranslator({ progress: [0, 0.25, 1] })
    const onProgress = vi.fn()
    await translateOnDevice({ text: 'un', from: 'fr', to: 'de', onProgress }, fake.env)
    expect(onProgress.mock.calls).toEqual([[0], [0.25], [1]])
  })

  it('translates line by line, keeping each break and each blank line between paragraphs, so they come back in step', async () => {
    const fake = fakeTranslator()
    const text = 'Premier vers,\nsecond vers.\n\n\nDeuxième.\n \nTroisième.\n'
    const result = await translateOnDevice({ text, from: 'fr', to: 'de' }, fake.env)
    expect(result).toEqual({
      ok: true,
      translation: '[de] Premier vers,\n[de] second vers.\n\n[de] Deuxième.\n\n[de] Troisième.',
    })
  })

  it('answers a translation whose lines pair with the passage’s, verse included', async () => {
    const text = 'Tyger Tyger, burning bright,\nIn the forests of the night;\n\nWhat immortal hand or eye,'
    /** A translator that runs a text's lines together, as the browser's is free to: only one line at a time keeps them. */
    const flattening = fakeTranslator({ translate: async (line) => `[de] ${line.replace(/\s+/g, ' ')}` })
    const result = await translateOnDevice({ text, from: 'en', to: 'de' }, flattening.env)
    expect(result.ok && pairParagraphs(text, result.translation)).toHaveLength(3)
  })

  it('takes a throw while translating as failed', async () => {
    const fake = fakeTranslator({ translate: () => Promise.reject(new DOMException('Too long', 'QuotaExceededError')) })
    expect(await translateOnDevice({ text: 'un', from: 'fr', to: 'de' }, fake.env)).toEqual({
      ok: false,
      problem: 'failed',
    })
  })

  it('answers unavailable without a Translator', async () => {
    expect(await translateOnDevice({ text: 'un', from: 'fr', to: 'de' }, {})).toEqual({
      ok: false,
      problem: 'unavailable',
    })
  })

  it('stops between paragraphs once aborted, and hands the signal to each translation', async () => {
    const controller = new AbortController()
    const signals: (AbortSignal | undefined)[] = []
    const fake = fakeTranslator({
      translate: async (text, _options, signal) => {
        signals.push(signal)
        controller.abort()
        return text
      },
    })
    const result = await translateOnDevice(
      { text: 'Un.\n\nDeux.\n\nTrois.', from: 'fr', to: 'de', signal: controller.signal },
      fake.env,
    )
    expect(result).toEqual({ ok: false, problem: 'failed' })
    expect(signals).toEqual([controller.signal])
  })
})
