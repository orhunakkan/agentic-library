import { describe, expect, it, vi } from 'vitest'
import {
  AnswerStore,
  type CardView,
  CLOSED,
  cardReducer,
  deviceKey,
  engineFor,
  type LookupTarget,
  nextRequest,
  openingTab,
  translateKey,
  translationText,
  wordKey,
  wordToSave,
} from '~/client/features/lookup/lookup-answers'
import type { WordAnswer } from '~/shared/lookup/contract'

const rect = {} as DOMRect
const TERM: LookupTarget = {
  kind: 'term',
  text: 'chaise,',
  term: 'chaise',
  context: 'In a chaise and four.',
  path: '/read/pride-and-prejudice/chapter-1/2',
  rect,
}
const PASSAGE: LookupTarget = {
  kind: 'passage',
  text: 'It is a truth.\n\nUniversally.',
  term: null,
  path: null,
  context: null,
  rect,
}
const VIEW: CardView = {
  book: 'pride-and-prejudice',
  lang: 'en',
  signedIn: true,
  target: TERM,
  term: 'chaise',
  tab: 'dictionary',
  to: 'tr',
  engine: null,
  canTranslate: true,
  device: 'unavailable',
}

describe('the card’s requests', () => {
  it('opens a term on Dictionary and a passage on its translation', () => {
    expect(openingTab(TERM)).toBe('dictionary')
    expect(openingTab(PASSAGE)).toBe('translate')
  })

  it('asks for the tab shown, by source, language and term', () => {
    expect(nextRequest(VIEW)).toEqual({
      key: 'dictionary|en|chaise',
      kind: 'word',
      request: { book: 'pride-and-prejudice', term: 'chaise', source: 'dictionary' },
    })
    expect(nextRequest({ ...VIEW, tab: 'wikipedia', term: 'acknowledge' })?.key).toBe(
      wordKey('wikipedia', 'en', 'acknowledge'),
    )
  })

  it('translates the term shown with its sentence, and a passage as selected without one', () => {
    expect(nextRequest({ ...VIEW, tab: 'translate' })).toEqual({
      key: 'tr|chaise',
      kind: 'translate',
      request: { book: 'pride-and-prejudice', text: 'chaise', context: 'In a chaise and four.', to: 'tr' },
    })
    expect(nextRequest({ ...VIEW, target: PASSAGE, term: null, tab: 'translate', to: 'de' })).toEqual({
      key: translateKey('de', PASSAGE.text),
      kind: 'translate',
      request: { book: 'pride-and-prejudice', text: PASSAGE.text, to: 'de' },
    })
    expect(nextRequest({ ...VIEW, target: { ...TERM, context: null }, tab: 'translate' })?.request).not.toHaveProperty(
      'context',
    )
  })

  it('asks for nothing when closed, signed out, without a target language or key, or without a term', () => {
    expect(nextRequest({ ...VIEW, target: null })).toBeNull()
    expect(nextRequest({ ...VIEW, signedIn: false })).toBeNull()
    expect(nextRequest({ ...VIEW, tab: 'translate', to: null })).toBeNull()
    expect(nextRequest({ ...VIEW, tab: 'translate', canTranslate: false })).toBeNull()
    expect(nextRequest({ ...VIEW, term: null })).toBeNull()
  })

  it('translates the term shown, or the selection when there is none', () => {
    expect(translationText(TERM, 'acknowledge')).toBe('acknowledge')
    expect(translationText(TERM, null)).toBe('chaise,')
    expect(translationText(PASSAGE, null)).toBe(PASSAGE.text)
    expect(translationText(null, 'x')).toBeNull()
  })
})

describe('the way a passage is translated', () => {
  it('uses the reader’s key when they have one and chose it, or chose nothing', () => {
    expect(engineFor({ canTranslate: true, engine: null, device: 'available' })).toBe('key')
    expect(engineFor({ canTranslate: true, engine: 'key', device: 'available' })).toBe('key')
    expect(engineFor({ canTranslate: true, engine: null, device: null })).toBe('key')
  })

  it('uses the device when the reader chose it, or has no key and the device can translate', () => {
    expect(engineFor({ canTranslate: true, engine: 'device', device: 'available' })).toBe('device')
    expect(engineFor({ canTranslate: true, engine: 'device', device: 'downloadable' })).toBe('device')
    expect(engineFor({ canTranslate: false, engine: null, device: 'available' })).toBe('device')
    expect(engineFor({ canTranslate: false, engine: 'key', device: 'downloading' })).toBe('device')
  })

  it('waits while the device is asked, and keeps a reader’s choice of the device even where it can’t translate', () => {
    expect(engineFor({ canTranslate: true, engine: 'device', device: null })).toBe('checking')
    expect(engineFor({ canTranslate: false, engine: null, device: null })).toBe('checking')
    expect(engineFor({ canTranslate: true, engine: 'device', device: 'unavailable' })).toBe('device')
    expect(engineFor({ canTranslate: false, engine: 'device', device: 'unavailable' })).toBeNull()
  })

  it('waits for the reader’s setup, so a reader with a key never starts on the device by mistake', () => {
    expect(engineFor({ canTranslate: null, engine: null, device: 'available' })).toBe('checking')
    expect(engineFor({ canTranslate: null, engine: 'device', device: 'available' })).toBe('checking')
    expect(nextRequest({ ...VIEW, tab: 'translate', canTranslate: null, device: 'available' })).toBeNull()
  })

  it('asks the device for the text from the book’s language, once its model is on the device', () => {
    const view: CardView = { ...VIEW, lang: 'fr-CA', target: PASSAGE, term: null, tab: 'translate', to: 'de' }
    expect(nextRequest({ ...view, engine: 'device', device: 'available' })).toEqual({
      key: deviceKey('fr', 'de', PASSAGE.text),
      kind: 'device',
      request: { text: PASSAGE.text, from: 'fr', to: 'de' },
    })
    expect(nextRequest({ ...view, canTranslate: false, device: 'available' })?.kind).toBe('device')
    expect(deviceKey('fr', 'de', 'x')).toBe('device|fr|de|x')
  })

  it('sends nothing to the device until its model is downloaded with a tap, nor while it is asked', () => {
    const view: CardView = { ...VIEW, tab: 'translate', engine: 'device' }
    expect(nextRequest({ ...view, device: 'downloadable' })).toBeNull()
    expect(nextRequest({ ...view, device: 'downloading' })).toBeNull()
    expect(nextRequest({ ...view, device: null })).toBeNull()
    expect(nextRequest({ ...view, canTranslate: false, engine: null, device: null })).toBeNull()
  })

  it('sends nothing, not even to the key, when the reader chose the device and it can’t translate this pair', () => {
    expect(nextRequest({ ...VIEW, tab: 'translate', engine: 'device', device: 'unavailable' })).toBeNull()
  })
})

describe('AnswerStore', () => {
  const found = { state: 'not-found' } as const

  it('sends once per key, holds the answer, and says when it changes', async () => {
    const changed = vi.fn()
    const store = new AnswerStore(changed)
    const request = vi.fn(async () => ({ ok: true as const, value: found }))
    store.load(wordKey('dictionary', 'en', 'chaise'), request)
    expect(store.word('dictionary', 'en', 'chaise')).toEqual({ status: 'loading' })
    store.load(wordKey('dictionary', 'en', 'chaise'), request)
    await vi.waitFor(() => expect(store.word('dictionary', 'en', 'chaise')).toMatchObject({ status: 'done', ok: true }))
    store.load(wordKey('dictionary', 'en', 'chaise'), request)
    expect(request).toHaveBeenCalledOnce()
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('forgets failures on retry and keeps answers', async () => {
    const store = new AnswerStore(() => {})
    store.load(translateKey('tr', 'chaise'), async () => ({ ok: false as const, problem: 'busy' as const }))
    store.load(wordKey('wikipedia', 'en', 'chaise'), async () => ({ ok: true as const, value: found }))
    await vi.waitFor(() => expect(store.translation('tr', 'chaise')).toMatchObject({ status: 'done' }))
    await vi.waitFor(() => expect(store.word('wikipedia', 'en', 'chaise')).toMatchObject({ status: 'done' }))
    store.retry()
    expect(store.translation('tr', 'chaise')).toBeNull()
    expect(store.word('wikipedia', 'en', 'chaise')).toMatchObject({ ok: true })
  })

  it('holds nothing for a missing term, target or text', () => {
    const store = new AnswerStore(() => {})
    expect(store.word('dictionary', 'en', null)).toBeNull()
    expect(store.translation(null, 'chaise')).toBeNull()
    expect(store.translation('tr', null)).toBeNull()
    expect(store.get('nothing')).toBeNull()
  })
})

describe('cardReducer', () => {
  it('opens on a selection, keeping a target already chosen over the default', () => {
    const opened = cardReducer(CLOSED, { type: 'open', target: TERM, to: 'tr', engine: 'device' })
    expect(opened).toEqual({ target: TERM, term: 'chaise', tab: 'dictionary', to: 'tr', engine: 'device' })
    const chosen = cardReducer(
      { ...opened, to: 'de', engine: 'key' },
      { type: 'open', target: PASSAGE, to: 'tr', engine: 'device' },
    )
    expect(chosen).toEqual({ target: PASSAGE, term: null, tab: 'translate', to: 'de', engine: 'key' })
    expect(cardReducer(CLOSED, { type: 'open', target: TERM, to: null, engine: null })).toMatchObject({
      to: null,
      engine: null,
    })
  })

  it('changes tab, follows a lemma back to Dictionary, picks a target and closes, keeping the target', () => {
    let state = cardReducer(CLOSED, { type: 'open', target: TERM, to: null, engine: null })
    state = cardReducer(state, { type: 'tab', tab: 'wikipedia' })
    expect(state.tab).toBe('wikipedia')
    state = cardReducer(state, { type: 'lemma', lemma: 'acknowledge' })
    expect(state).toMatchObject({ term: 'acknowledge', tab: 'dictionary' })
    state = cardReducer(state, { type: 'to', to: 'fr' })
    expect(state.to).toBe('fr')
    state = cardReducer(state, { type: 'engine', engine: 'device' })
    expect(state.engine).toBe('device')
    expect(cardReducer(state, { type: 'close' })).toMatchObject({ target: null, to: 'fr', engine: 'device' })
  })
})

describe('AnswerStore.send', () => {
  it('sends the request the card needs, and nothing when it needs none', async () => {
    const store = new AnswerStore(() => {})
    const requests = {
      lookUpWord: vi.fn(async () => ({ ok: true as const, value: { state: 'not-found' as const } })),
      translate: vi.fn(async () => ({ ok: true as const, value: { translation: '[tr] chaise', model: 'm' } })),
      translateOnDevice: vi.fn(),
    }
    store.send(nextRequest(VIEW), requests)
    store.send(nextRequest({ ...VIEW, tab: 'translate' }), requests)
    store.send(null, requests)
    expect(requests.lookUpWord).toHaveBeenCalledWith({
      book: 'pride-and-prejudice',
      term: 'chaise',
      source: 'dictionary',
    })
    expect(requests.translate).toHaveBeenCalledOnce()
    expect(requests.translateOnDevice).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(store.translation('tr', 'chaise')).toMatchObject({ ok: true }))
  })

  it('sends a device request to the device alone, never to the translate route, and holds its progress', async () => {
    const changed = vi.fn()
    const store = new AnswerStore(changed)
    const download = Promise.withResolvers<void>()
    const requests = {
      lookUpWord: vi.fn(),
      translate: vi.fn(),
      translateOnDevice: vi.fn(async ({ text, onProgress }: { text: string; onProgress?: (n: number) => void }) => {
        onProgress?.(0.5)
        await download.promise
        return { ok: true as const, translation: `[de] ${text}` }
      }),
    }
    const next = nextRequest({ ...VIEW, tab: 'translate', to: 'de', engine: 'device', device: 'available' })
    store.send(next, requests)
    expect(requests.translateOnDevice).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'chaise', from: 'en', to: 'de' }),
    )
    expect(store.deviceTranslation('en', 'de', 'chaise')).toEqual({ status: 'loading' })
    expect(store.progress(deviceKey('en', 'de', 'chaise'))).toBe(0.5)
    download.resolve()
    await vi.waitFor(() =>
      expect(store.deviceTranslation('en', 'de', 'chaise')).toEqual({ status: 'done', ok: true, value: '[de] chaise' }),
    )
    expect(requests.translate).not.toHaveBeenCalled()
    expect(store.deviceTranslation('en', 'de', null)).toBeNull()
    expect(store.progress('nothing')).toBeNull()
  })

  it('holds the device’s failure as its problem', async () => {
    const store = new AnswerStore(() => {})
    const requests = {
      lookUpWord: vi.fn(),
      translate: vi.fn(),
      translateOnDevice: vi.fn(async () => ({ ok: false as const, problem: 'failed' as const })),
    }
    store.send(
      { key: deviceKey('en', 'de', 'x'), kind: 'device', request: { text: 'x', from: 'en', to: 'de' } },
      requests,
    )
    await vi.waitFor(() =>
      expect(store.deviceTranslation('en', 'de', 'x')).toEqual({ status: 'done', ok: false, problem: 'failed' }),
    )
  })
})

describe('wordToSave', () => {
  const POSITION = { chapter: 'chapter-1', page: 2 }
  const found = (definitions: { text: string; lemma?: string }[]): WordAnswer => ({
    state: 'found',
    source: 'dictionary',
    term: 'chaise',
    language: 'fr',
    languageName: 'French',
    otherLanguage: true,
    senses: [{ partOfSpeech: 'Noun', definitions }],
    url: 'https://en.wiktionary.org/wiki/chaise',
  })

  it('saves a found dictionary word with its definition, lemma, sentence and page', () => {
    expect(
      wordToSave('pride-and-prejudice', found([{ text: 'Plural of chair.', lemma: 'chair' }]), TERM, POSITION),
    ).toEqual({
      book: 'pride-and-prejudice',
      term: 'chaise',
      position: POSITION,
      sentence: 'In a chaise and four.',
      lemma: 'chair',
      language: 'fr',
      definition: 'Noun: Plural of chair.',
    })
  })

  it('leaves out a sentence and a lemma it doesn’t have', () => {
    const saved = wordToSave('b', found([{ text: 'A carriage.' }]), { ...TERM, context: null }, POSITION)
    expect(saved).toEqual({
      book: 'b',
      term: 'chaise',
      position: POSITION,
      language: 'fr',
      definition: 'Noun: A carriage.',
    })
  })

  it('saves nothing from Wikipedia, a word not found, or an entry with no definition', () => {
    const wikipedia: WordAnswer = {
      state: 'found',
      source: 'wikipedia',
      title: 'T',
      description: null,
      extract: 'E',
      url: 'u',
    }
    expect(wordToSave('b', wikipedia, TERM, POSITION)).toBeNull()
    expect(wordToSave('b', { state: 'not-found' }, TERM, POSITION)).toBeNull()
    expect(wordToSave('b', found([]), TERM, POSITION)).toBeNull()
  })
})
