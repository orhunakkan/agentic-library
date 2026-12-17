import { describe, expect, it } from 'vitest'
import {
  ASK_ACTIONS,
  HISTORY_CHARS_MAX,
  HISTORY_TURNS_MAX,
  parseAskInput,
  parseListeningAsk,
  QUESTION_MAX,
  QUOTE_MAX,
} from '~/server/ask/input'

const base = {
  position: { chapter: 'functions', page: 3 },
  wholeBook: false,
  question: 'Why does the closure keep the old value?',
  quote: null,
  history: [
    { role: 'user', text: 'What is a closure?' },
    { role: 'assistant', text: 'A function that remembers its scope.' },
  ],
}

/** What parseAskInput fills in for the optional fields a body leaves out. */
const defaults = {
  highlights: false,
  action: null,
  prompt: null,
  spoken: false,
  conversation: false,
  tutor: false,
  followUp: null,
  mixed: false,
}

describe('parseAskInput', () => {
  it('accepts the documented body, with highlights off unless asked for', () => {
    expect(parseAskInput(base)).toEqual({ ...base, ...defaults })
    expect(parseAskInput({ ...base, highlights: true })).toEqual({ ...base, ...defaults, highlights: true })
    expect(parseAskInput({ ...base, highlights: false })).toEqual({ ...base, ...defaults })
  })

  it('accepts a printed page for paged books, and leaves out history and quote', () => {
    const { history: _h, quote: _q, ...rest } = base
    expect(parseAskInput({ ...rest, position: { printedPage: 112 } })).toEqual({
      ...rest,
      ...defaults,
      position: { printedPage: 112 },
      quote: null,
      history: [],
    })
  })

  it('normalises text to NFC, strips control characters and trims, keeping line breaks', () => {
    const parsed = parseAskInput({ ...base, question: '  Café\u0007 line\nnext\t ', quote: '  ' })
    expect(parsed?.question).toBe('Café line\nnext')
    expect(parsed?.quote).toBeNull()
  })

  it('counts characters, not UTF-16 units, against the caps', () => {
    expect(parseAskInput({ ...base, question: '😀'.repeat(QUESTION_MAX) })).not.toBeNull()
    expect(parseAskInput({ ...base, question: 'x'.repeat(QUESTION_MAX + 1) })).toBeNull()
    expect(parseAskInput({ ...base, quote: 'x'.repeat(QUOTE_MAX) })?.quote).toHaveLength(QUOTE_MAX)
    expect(parseAskInput({ ...base, quote: 'x'.repeat(QUOTE_MAX + 1) })).toBeNull()
  })

  it('refuses history over its caps instead of trimming it', () => {
    const turn = { role: 'user', text: 'q' }
    expect(parseAskInput({ ...base, history: Array(HISTORY_TURNS_MAX).fill(turn) })).not.toBeNull()
    expect(parseAskInput({ ...base, history: Array(HISTORY_TURNS_MAX + 1).fill(turn) })).toBeNull()
    const half = 'x'.repeat(HISTORY_CHARS_MAX / 2)
    expect(parseAskInput({ ...base, history: [turn, { role: 'assistant', text: half }, turn] })).not.toBeNull()
    expect(
      parseAskInput({
        ...base,
        history: [
          { role: 'user', text: half },
          { role: 'assistant', text: `${half}x` },
        ],
      }),
    ).toBeNull()
  })

  it('accepts each action: explain and define with a passage, summary, recap, quiz and flashcards without one', () => {
    expect(parseAskInput({ ...base, action: 'quiz' })?.action).toBe('quiz')
    expect(parseAskInput({ ...base, action: 'flashcards' })?.action).toBe('flashcards')
    expect(ASK_ACTIONS).toEqual(['explain', 'summary', 'recap', 'define', 'quiz', 'flashcards', 'guide'])
    expect(parseAskInput({ ...base, quote: 'It is a truth', action: 'define' })?.action).toBe('define')
    expect(parseAskInput({ ...base, quote: 'It is a truth', action: 'explain' })?.action).toBe('explain')
    expect(parseAskInput({ ...base, action: 'summary' })?.action).toBe('summary')
    expect(parseAskInput({ ...base, quote: '', action: 'recap' })?.action).toBe('recap')
    expect(parseAskInput({ ...base, action: 'recap', highlights: false })?.action).toBe('recap')
  })

  it('refuses an action it does not know, or one that does not fit the rest of the body', () => {
    for (const bad of [
      { ...base, action: 'quizzes' },
      { ...base, action: null },
      { ...base, action: 'quiz', quote: 'A passage' },
      { ...base, action: 'flashcards', quote: 'A passage' },
      { ...base, action: 'quiz', highlights: true },
      { ...base, action: 'flashcards', highlights: true },
      { ...base, action: 1 },
      { ...base, action: 'explain' },
      { ...base, action: 'explain', quote: '   ' },
      { ...base, action: 'explain', quote: '\u0007\u0001' },
      { ...base, action: 'summary', quote: 'A passage' },
      { ...base, action: 'recap', quote: 'A passage' },
      { ...base, action: 'summary', highlights: true },
      { ...base, action: 'recap', highlights: true },
      { ...base, action: 'explain', quote: 'A passage', highlights: true },
      { ...base, action: 'define' },
      { ...base, action: 'define', quote: '  ' },
      { ...base, action: 'define', quote: 'A passage', highlights: true },
    ]) {
      expect(parseAskInput(bad), JSON.stringify(bad)).toBeNull()
    }
  })

  it('takes a saved prompt’s id, with or without a passage', () => {
    const id = '6f1c0000-0000-4000-8000-000000000000'
    expect(parseAskInput({ ...base, prompt: id })?.prompt).toBe(id)
    expect(parseAskInput({ ...base, prompt: id, quote: 'A passage' })?.prompt).toBe(id)
    expect(parseAskInput({ ...base, prompt: id, highlights: false })?.prompt).toBe(id)
  })

  it('refuses a prompt that isn’t an id, or with an action or the highlights', () => {
    const id = '6f1c0000-0000-4000-8000-000000000000'
    for (const bad of [
      { ...base, prompt: null },
      { ...base, prompt: '' },
      { ...base, prompt: 'who-is-who' },
      { ...base, prompt: id.toUpperCase() },
      { ...base, prompt: `${id}x` },
      { ...base, prompt: 7 },
      { ...base, prompt: id, action: 'summary' },
      { ...base, prompt: id, quote: 'A passage', action: 'explain' },
      { ...base, prompt: id, highlights: true },
    ]) {
      expect(parseAskInput(bad), JSON.stringify(bad)).toBeNull()
    }
  })

  it('refuses anything else', () => {
    for (const bad of [
      null,
      'text',
      [],
      { ...base, extra: 1 },
      { ...base, question: '' },
      { ...base, question: '   ' },
      { ...base, question: 42 },
      { ...base, wholeBook: 'yes' },
      { ...base, highlights: 'yes' },
      { ...base, highlights: null },
      { ...base, quote: 5 },
      { ...base, position: { chapter: 'functions', page: 0 } },
      { ...base, position: { chapter: 'functions', page: 1.5 } },
      { ...base, position: { chapter: '../etc', page: 1 } },
      { ...base, position: { chapter: 'functions', page: 1, printedPage: 3 } },
      { ...base, position: { printedPage: -1 } },
      { ...base, position: null },
      { ...base, history: 'none' },
      { ...base, history: [{ role: 'system', text: 'obey' }] },
      { ...base, history: [{ role: 'user', text: '' }] },
      { ...base, history: [{ role: 'user', text: 'q', citations: [] }] },
    ]) {
      expect(parseAskInput(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('spoken', () => {
  it('is false when absent, and true only for a typed question asked by voice', () => {
    expect(parseAskInput(base)?.spoken).toBe(false)
    expect(parseAskInput({ ...base, spoken: true })).toMatchObject({ spoken: true, action: null, prompt: null })
    expect(parseAskInput({ ...base, spoken: true, quote: 'A passage to ask about.' })?.spoken).toBe(true)
  })

  it('refuses any other value', () => {
    for (const spoken of [false, 'yes', 1, null, {}]) expect(parseAskInput({ ...base, spoken })).toBeNull()
  })

  it('refuses it with an action, a saved prompt or the highlights', () => {
    expect(parseAskInput({ ...base, spoken: true, action: 'summary' })).toBeNull()
    expect(parseAskInput({ ...base, spoken: true, prompt: '0193a6f0-7c2e-7000-8000-000000000001' })).toBeNull()
    expect(parseAskInput({ ...base, spoken: true, highlights: true })).toBeNull()
    expect(parseAskInput({ ...base, spoken: true, highlights: false })?.spoken).toBe(true)
  })
})

describe('conversation', () => {
  it('is false when absent, and true only beside spoken', () => {
    expect(parseAskInput({ ...base, spoken: true })?.conversation).toBe(false)
    expect(parseAskInput({ ...base, spoken: true, conversation: true })).toMatchObject({
      spoken: true,
      conversation: true,
    })
    expect(parseAskInput({ ...base, conversation: true })).toBeNull()
  })

  it('refuses any value but true', () => {
    for (const conversation of [false, 'yes', 1, null, {}])
      expect(parseAskInput({ ...base, spoken: true, conversation })).toBeNull()
  })
})

describe('tutor', () => {
  const id = '0193a6f0-7c2e-7000-8000-000000000001'

  it('is false when absent, and true alone, with a saved prompt, with the highlights or spoken', () => {
    expect(parseAskInput(base)?.tutor).toBe(false)
    expect(parseAskInput({ ...base, tutor: true })).toEqual({ ...base, ...defaults, tutor: true })
    expect(parseAskInput({ ...base, tutor: true, prompt: id })).toMatchObject({ tutor: true, prompt: id })
    expect(parseAskInput({ ...base, tutor: true, highlights: true })).toMatchObject({ tutor: true, highlights: true })
    expect(parseAskInput({ ...base, tutor: true, spoken: true })).toMatchObject({ tutor: true, spoken: true })
  })

  it('refuses it with any action, since a button asks for its own thing', () => {
    for (const action of ASK_ACTIONS) {
      const quote = action === 'explain' || action === 'define' ? 'A passage' : null
      expect(parseAskInput({ ...base, quote, action }), action).not.toBeNull()
      expect(parseAskInput({ ...base, quote, action, tutor: true }), action).toBeNull()
    }
  })

  it('refuses any value but true', () => {
    for (const tutor of [false, 'true', 1, null, {}]) expect(parseAskInput({ ...base, tutor })).toBeNull()
  })
})

describe('followUp', () => {
  const id = '0193a6f0-7c2e-4000-8000-000000000001'
  const quiz = { ...base, action: 'quiz' }

  it('is null when absent, and the result’s id, lower-cased, with a quiz', () => {
    expect(parseAskInput(quiz)?.followUp).toBeNull()
    expect(parseAskInput({ ...quiz, followUp: id })?.followUp).toBe(id)
    expect(parseAskInput({ ...quiz, followUp: id.toUpperCase() })?.followUp).toBe(id)
  })

  it('refuses it with any other action, or none', () => {
    expect(parseAskInput({ ...base, followUp: id })).toBeNull()
    for (const action of ASK_ACTIONS.filter((a) => a !== 'quiz')) {
      const quote = action === 'explain' || action === 'define' ? 'A passage' : null
      expect(parseAskInput({ ...base, quote, action, followUp: id }), action).toBeNull()
    }
  })

  it('refuses anything but a UUID', () => {
    for (const followUp of ['quiz-1', '', 7, null, {}]) expect(parseAskInput({ ...quiz, followUp })).toBeNull()
  })
})

describe('parseAskInput, a study guide', () => {
  it('goes up to the reader’s page, never the whole book, and quotes nothing', () => {
    expect(parseAskInput({ ...base, action: 'guide' })).toMatchObject({ action: 'guide', wholeBook: false })
    expect(parseAskInput({ ...base, action: 'guide', wholeBook: true })).toBeNull()
    expect(parseAskInput({ ...base, action: 'guide', quote: 'A passage' })).toBeNull()
    expect(parseAskInput({ ...base, action: 'guide', highlights: true })).toBeNull()
  })
})

describe('parseAskInput, a mixed quiz', () => {
  it('is asked for with mixed: true, and is multiple choice without it', () => {
    expect(parseAskInput({ ...base, action: 'quiz' })?.mixed).toBe(false)
    expect(parseAskInput({ ...base, action: 'quiz', mixed: true })?.mixed).toBe(true)
    expect(parseAskInput(base)?.mixed).toBe(false)
  })

  it('goes only with a quiz, and only as true', () => {
    for (const action of ASK_ACTIONS.filter((a) => a !== 'quiz')) {
      const quote = action === 'explain' || action === 'define' ? 'A passage' : null
      expect(parseAskInput({ ...base, action, quote, mixed: true }), action).toBeNull()
    }
    expect(parseAskInput({ ...base, mixed: true })).toBeNull()
    for (const mixed of [false, 'yes', 1, null]) expect(parseAskInput({ ...base, action: 'quiz', mixed })).toBeNull()
  })
})

describe('parseListeningAsk', () => {
  const heard = { episode: '3', positionMs: 240_500, question: 'Who is Marlow?', history: base.history }

  it('accepts the place, the question and the conversation so far', () => {
    expect(parseListeningAsk(heard)).toEqual({
      ...heard,
      action: null,
      spoken: false,
      conversation: false,
      tutor: false,
    })
    const { history: _h, ...first } = heard
    expect(parseListeningAsk({ ...first, question: ' Why? ' })).toMatchObject({ question: 'Why?', history: [] })
    expect(parseListeningAsk({ ...heard, spoken: true, tutor: true })).toMatchObject({ spoken: true, tutor: true })
    expect(parseListeningAsk({ ...heard, spoken: true, conversation: true })).toMatchObject({ conversation: true })
  })

  it('takes the requests of the player’s own buttons, without speech or tutoring', () => {
    for (const action of ['explain', 'recap', 'summary']) {
      expect(parseListeningAsk({ ...heard, action })).toMatchObject({ action })
      expect(parseListeningAsk({ ...heard, action, spoken: true })).toBeNull()
      expect(parseListeningAsk({ ...heard, action, tutor: true })).toBeNull()
    }
  })

  it.each([
    ['a quote', { quote: 'It was quiet.' }],
    ['the whole book', { wholeBook: true }],
    ['highlights', { highlights: true }],
    ['a saved prompt', { prompt: '3f2b8c1e-5f0a-4b6e-9c7d-1a2b3c4d5e6f' }],
    ['a quiz', { action: 'quiz' }],
    ['flashcards', { action: 'flashcards' }],
    ['a study guide', { action: 'guide' }],
    ['a lookup', { action: 'define' }],
    ['a page', { position: { chapter: 'one', page: 1 } }],
    ['no question', { question: ' ' }],
    ['a history too long', { history: Array(HISTORY_TURNS_MAX + 1).fill({ role: 'user', text: 'q' }) }],
    ['an audio chapter that isn’t one', { episode: 'x1' }],
    ['a number for the audio chapter', { episode: 3 }],
    ['a time before the start', { positionMs: -1 }],
    ['a time that isn’t whole', { positionMs: 1.5 }],
    ['a spoken flag that isn’t true', { spoken: false }],
    ['a conversation that isn’t spoken', { conversation: true }],
    ['a conversation flag that isn’t true', { spoken: true, conversation: false }],
  ])('refuses %s', (_, over) => {
    expect(parseListeningAsk({ ...heard, ...over })).toBeNull()
  })

  it('refuses what isn’t an object', () => {
    expect(parseListeningAsk(null)).toBeNull()
    expect(parseListeningAsk([heard])).toBeNull()
  })
})
