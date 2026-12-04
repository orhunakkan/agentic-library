import type { PagePosition } from '~/shared/content/position'
import type { TranslateAnswer, TranslateRequest, WordAnswer, WordRequest, WordSource } from '~/shared/lookup/contract'
import { primaryLanguage, type TranslateLanguage } from '~/shared/lookup/languages'
import type { SaveWordRequest } from '~/shared/vocabulary/contract'
import { definitionText, entryLemma } from '~/shared/vocabulary/definition'
import { type DeviceAvailability, type DeviceTranslation, translateOnDevice } from './device-translator'
import { type LookupResult, lookUpWord, type TranslateProblem, translate, type WordProblem } from './lookup-client'
import type { TranslateEngine } from './lookup-prefs'

export interface LookupTarget {
  kind: 'term' | 'passage'
  text: string
  term: string | null
  context: string | null
  /** The canonical path of the page the selection is on, or null when it isn't on a page. */
  path: string | null
  rect: DOMRect
}

export type LookupTab = WordSource | 'translate'

export type Loaded<T, P extends string> = { status: 'loading' } | ({ status: 'done' } & LookupResult<T, P>)

export const wordKey = (source: WordSource, lang: string, term: string) => `${source}|${lang}|${term}`
export const translateKey = (to: TranslateLanguage, text: string) => `${to}|${text}`
export const deviceKey = (from: string, to: TranslateLanguage, text: string) => `device|${from}|${to}|${text}`

export type DeviceProblem = Extract<DeviceTranslation, { ok: false }>['problem']

export const openingTab = (target: Pick<LookupTarget, 'kind'>): LookupTab =>
  target.kind === 'term' ? 'dictionary' : 'translate'

export function translationText(target: LookupTarget | null, term: string | null): string | null {
  if (!target) return null
  return target.kind === 'term' ? (term ?? target.text) : target.text
}

export interface DeviceTranslateRequest {
  text: string
  /** The book's language: the device translates from it alone. */
  from: string
  to: TranslateLanguage
}

export type NextRequest =
  | { key: string; kind: 'word'; request: WordRequest }
  | { key: string; kind: 'translate'; request: TranslateRequest }
  | { key: string; kind: 'device'; request: DeviceTranslateRequest }

export interface CardView {
  book: string
  lang: string
  signedIn: boolean
  target: LookupTarget | null
  term: string | null
  tab: LookupTab
  to: TranslateLanguage | null
  /** The way to translate the reader chose in this browser, or null when they never chose. */
  engine: TranslateEngine | null
  /** Whether the reader's key, or endpoint, can translate; null until their setup says, and when signed out. */
  canTranslate: boolean | null
  /** What the browser's own translator can do for this pair, or null while it is being asked. */
  device: DeviceAvailability | null
}

/**
 * The way this card translates: the reader's key when they have one and didn't choose the device, the device when
 * they chose it or have no key and it can translate the pair, 'checking' while that depends on the device's answer,
 * and null when neither can. A reader with a key who chose the device keeps the device even where it can't translate
 * the pair: the card says so, and nothing goes to their provider until they choose their key.
 */
export function engineFor({
  canTranslate,
  engine,
  device,
}: Pick<CardView, 'canTranslate' | 'engine' | 'device'>): TranslateEngine | 'checking' | null {
  if (canTranslate && engine !== 'device') return 'key'
  if (canTranslate === null || device === null) return 'checking'
  return device !== 'unavailable' || canTranslate ? 'device' : null
}

/** The device's request for the card's text, whether or not its model is downloaded yet. */
export function deviceRequest(view: CardView): NextRequest | null {
  const text = translationText(view.target, view.term)
  if (!view.to || !text) return null
  const from = primaryLanguage(view.lang)
  return { key: deviceKey(from, view.to, text), kind: 'device', request: { text, from, to: view.to } }
}

export function nextRequest(view: CardView): NextRequest | null {
  const { target, term, tab, to } = view
  if (!target || !view.signedIn) return null
  if (tab !== 'translate')
    return term
      ? { key: wordKey(tab, view.lang, term), kind: 'word', request: { book: view.book, term, source: tab } }
      : null
  const text = translationText(target, term)
  if (!to || !text) return null
  const engine = engineFor(view)
  /** A model still to download waits for a tap: the browser downloads one only from a tap. */
  if (engine === 'device') return view.device === 'available' ? deviceRequest(view) : null
  if (engine !== 'key') return null
  const context = target.kind === 'term' ? target.context : null
  return {
    key: translateKey(to, text),
    kind: 'translate',
    request: { book: view.book, text, ...(context ? { context } : {}), to },
  }
}

/**
 * The word to save for a card's answer: a dictionary entry found, with its definition, the lemma it names, the
 * sentence the word was selected in and the page. Null for any other answer, which is never saved.
 */
export function wordToSave(
  book: string,
  answer: WordAnswer,
  target: LookupTarget,
  position: PagePosition,
): SaveWordRequest | null {
  if (answer.state !== 'found' || answer.source !== 'dictionary') return null
  const definition = definitionText(answer)
  if (!definition) return null
  const lemma = entryLemma(answer)
  return {
    book,
    term: answer.term,
    position,
    ...(target.context ? { sentence: target.context } : {}),
    ...(lemma ? { lemma } : {}),
    language: answer.language,
    definition,
  }
}

export interface CardState {
  target: LookupTarget | null
  term: string | null
  tab: LookupTab
  to: TranslateLanguage | null
  engine: TranslateEngine | null
}

export const CLOSED: CardState = { target: null, term: null, tab: 'dictionary', to: null, engine: null }

export type CardAction =
  | { type: 'open'; target: LookupTarget; to: TranslateLanguage | null; engine: TranslateEngine | null }
  | { type: 'close' }
  | { type: 'tab'; tab: LookupTab }
  | { type: 'lemma'; lemma: string }
  | { type: 'to'; to: TranslateLanguage }
  | { type: 'engine'; engine: TranslateEngine }

export function cardReducer(state: CardState, action: CardAction): CardState {
  switch (action.type) {
    case 'open':
      return {
        target: action.target,
        term: action.target.term,
        tab: openingTab(action.target),
        to: state.to ?? action.to,
        engine: state.engine ?? action.engine,
      }
    case 'close':
      return { ...state, target: null }
    case 'tab':
      return { ...state, tab: action.tab }
    case 'lemma':
      return { ...state, term: action.lemma, tab: 'dictionary' }
    case 'to':
      return { ...state, to: action.to }
    case 'engine':
      return { ...state, engine: action.engine }
  }
}

const asResult = (translated: DeviceTranslation): LookupResult<string, DeviceProblem> =>
  translated.ok ? { ok: true, value: translated.translation } : translated

export class AnswerStore {
  private readonly answers = new Map<string, Loaded<unknown, string>>()
  /** How much of the device's model has downloaded for each device request, from 0 to 1. */
  private readonly downloaded = new Map<string, number>()

  constructor(private readonly changed: () => void) {}

  get<T, P extends string>(key: string): Loaded<T, P> | null {
    return (this.answers.get(key) as Loaded<T, P> | undefined) ?? null
  }

  word(source: WordSource, lang: string, term: string | null): Loaded<WordAnswer, WordProblem> | null {
    return term ? this.get(wordKey(source, lang, term)) : null
  }

  translation(to: TranslateLanguage | null, text: string | null): Loaded<TranslateAnswer, TranslateProblem> | null {
    return to && text ? this.get(translateKey(to, text)) : null
  }

  deviceTranslation(
    from: string,
    to: TranslateLanguage | null,
    text: string | null,
  ): Loaded<string, DeviceProblem> | null {
    return to && text ? this.get(deviceKey(from, to, text)) : null
  }

  progress(key: string): number | null {
    return this.downloaded.get(key) ?? null
  }

  load<T, P extends string>(key: string, request: () => Promise<LookupResult<T, P>>): void {
    if (this.answers.has(key)) return
    this.answers.set(key, { status: 'loading' })
    this.changed()
    void request().then((result) => {
      this.answers.set(key, { status: 'done', ...result })
      this.changed()
    })
  }

  send(next: NextRequest | null, requests = { lookUpWord, translate, translateOnDevice }): void {
    if (next?.kind === 'word') this.load(next.key, () => requests.lookUpWord(next.request))
    else if (next?.kind === 'translate') this.load(next.key, () => requests.translate(next.request))
    else if (next?.kind === 'device') {
      const onProgress = (loaded: number) => {
        this.downloaded.set(next.key, loaded)
        this.changed()
      }
      this.load(next.key, () => requests.translateOnDevice({ ...next.request, onProgress }).then(asResult))
    }
  }

  retry(): void {
    for (const [key, value] of this.answers) if (value.status === 'done' && !value.ok) this.answers.delete(key)
    this.changed()
  }
}
