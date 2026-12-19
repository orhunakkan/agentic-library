/**
 * The browser's built-in translator (the Translator API, in Chrome on desktop), which translates on the device after
 * downloading a model per language pair once, and sends the text nowhere. Only what Folio uses is typed here, read from
 * `globalThis.Translator` as `unknown` and narrowed, so no type package is pinned.
 * https://developer.mozilla.org/en-US/docs/Web/API/Translator
 */

import { isObject } from '~/shared/lib/json-shape'

export type DeviceAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available'

const AVAILABILITIES: readonly DeviceAvailability[] = ['unavailable', 'downloadable', 'downloading', 'available']

export type DeviceTranslation = { ok: true; translation: string } | { ok: false; problem: 'unavailable' | 'failed' }

export interface DeviceRequest {
  text: string
  /** The book's language, as a BCP 47 code. */
  from: string
  to: string
  signal?: AbortSignal
  /** The model's download progress, from 0 to 1, while the browser downloads it. */
  onProgress?: (loaded: number) => void
}

interface Pair {
  sourceLanguage: string
  targetLanguage: string
}

interface TranslatorFactory {
  availability: (pair: Pair) => unknown
  create: (options: Pair & { monitor: (monitor: unknown) => void }) => unknown
}

interface DeviceTranslator {
  translate: (text: string, options: { signal?: AbortSignal }) => unknown
}

type Env = object

function factoryOf(env: Env): TranslatorFactory | null {
  const found: unknown = Reflect.get(env, 'Translator')
  if ((typeof found !== 'object' && typeof found !== 'function') || found === null) return null
  const { availability, create } = found as Record<string, unknown>
  return typeof availability === 'function' && typeof create === 'function' ? (found as TranslatorFactory) : null
}

const isDeviceTranslator = (value: unknown): value is DeviceTranslator =>
  isObject(value) && typeof value.translate === 'function'

export const deviceTranslatorSupported = (env: Env = globalThis): boolean => factoryOf(env) !== null

export async function deviceAvailability(from: string, to: string, env: Env = globalThis): Promise<DeviceAvailability> {
  const factory = factoryOf(env)
  if (!factory) return 'unavailable'
  try {
    const answer: unknown = await factory.availability({ sourceLanguage: from, targetLanguage: to })
    return AVAILABILITIES.find((a) => a === answer) ?? 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** The translators made on this page, one per language pair, kept for the page's life. */
const translators = new WeakMap<TranslatorFactory, Map<string, Promise<DeviceTranslator>>>()

function translatorFor(factory: TranslatorFactory, from: string, to: string, onProgress?: (loaded: number) => void) {
  const made = translators.get(factory) ?? new Map<string, Promise<DeviceTranslator>>()
  translators.set(factory, made)
  const pair = `${from}|${to}`
  const known = made.get(pair)
  if (known) return known
  const monitor = (target: unknown) => {
    if (!(target instanceof EventTarget)) return
    target.addEventListener('downloadprogress', (event) => {
      const loaded: unknown = Reflect.get(event, 'loaded')
      if (typeof loaded === 'number') onProgress?.(loaded)
    })
  }
  /**
   * No abort signal goes to `create`: aborting one after it resolves destroys the translator, which is kept for the
   * next passage. `create` is called before anything is awaited, so it runs inside the tap that asked for a download.
   */
  const making = Promise.resolve(factory.create({ sourceLanguage: from, targetLanguage: to, monitor })).then(
    (translator) => {
      if (!isDeviceTranslator(translator)) throw new TypeError('Not a translator')
      return translator
    },
  )
  made.set(pair, making)
  making.catch(() => made.delete(pair))
  return making
}

function lineBreakAfter(separator: string): string {
  if (!separator) return ''
  return /\n\s*\n/u.test(separator) ? '\n\n' : '\n'
}

/**
 * The text's lines, each with the break that follows it: a blank line between paragraphs, or a single line break, as
 * in verse. Each line is translated alone, so the translation has the same lines as the passage, whatever the browser
 * does with a line break inside a text, and pairParagraphs can set each line above its translation.
 */
function linesOf(text: string): { line: string; after: string }[] {
  const parts = text.trim().split(/([^\S\n]*\n\s*)/u)
  const lines: { line: string; after: string }[] = []
  for (let i = 0; i < parts.length; i += 2) {
    lines.push({ line: parts[i] ?? '', after: lineBreakAfter(parts[i + 1] ?? '') })
  }
  return lines
}

export async function translateOnDevice(
  { text, from, to, signal, onProgress }: DeviceRequest,
  env: Env = globalThis,
): Promise<DeviceTranslation> {
  const factory = factoryOf(env)
  if (!factory) return { ok: false, problem: 'unavailable' }
  try {
    const translator = await translatorFor(factory, from, to, onProgress)
    let translation = ''
    for (const { line, after } of linesOf(text)) {
      if (signal?.aborted) return { ok: false, problem: 'failed' }
      const answer: unknown = await translator.translate(line, { signal })
      if (typeof answer !== 'string') return { ok: false, problem: 'failed' }
      translation += answer + after
    }
    return { ok: true, translation }
  } catch {
    return { ok: false, problem: 'failed' }
  }
}
