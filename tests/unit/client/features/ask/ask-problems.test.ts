import { describe, expect, it } from 'vitest'
import type { AskProblem } from '~/client/features/ask/ask-client'
import { canRetry, failureMessage, PROBLEM_MESSAGES, problemMessage } from '~/client/features/ask/ask-problems'
import type { AiProvider } from '~/shared/lib/ai-models'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
/** Each problem's sentence as Ask shows it in English. */
const PROBLEM_TEXT = Object.fromEntries(
  Object.entries(PROBLEM_MESSAGES).map(([problem, message]) => [problem, english._(message)]),
) as Record<AskProblem, string>
/** `problemMessage` in English, as the panel shows it. */
const said = (problem: AskProblem, provider?: AiProvider) => english._(problemMessage(problem, provider))
/** `failureMessage` in English, as a failed answer's turn shows it. */
const failureText = (...args: Parameters<typeof failureMessage>) => english._(failureMessage(...args))

describe('PROBLEM_MESSAGES', () => {
  it('says each reason there is no answer in plain words', () => {
    expect(PROBLEM_TEXT).toEqual({
      signed_out: 'Sign in and add an Anthropic API key to ask questions about this book.',
      no_key: 'Add an Anthropic API key to ask questions.',
      not_found: 'Couldn’t get an answer. Try again.',
      no_prompt: 'That prompt isn’t there any more. It may have been deleted on another device.',
      invalid: 'Couldn’t get an answer. Try again.',
      too_little: 'Read a little further first: there isn’t enough on these pages yet to make questions from.',
      too_early: 'Listen a little further first: there isn’t enough of the book yet to answer from.',
      no_text: 'Folio doesn’t have this audiobook’s words up to this moment yet.',
      limit: 'You’ve asked a lot this hour.',
      too_long: 'This book is too long for Ask for now.',
      key_rejected: 'Anthropic rejected your API key. Update it on the API keys page.',
      billing: 'Anthropic couldn’t bill your account. Check your plan or credits in the Claude Console.',
      busy: 'Anthropic is busy. Try again in a moment.',
      bad_format: 'The answer didn’t come back as a quiz. Try again.',
      refusal: 'Claude couldn’t answer that question.',
      unreachable: 'Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.',
      failed: 'Couldn’t get an answer. Try again.',
    })
  })
})

describe('a study guide with nothing to write it from', () => {
  it('says so, rather than to try again, as when a later quiz went all right', () => {
    const text = failureText('invalid', undefined, 'guide')
    expect(text).toBe('There’s nothing you still miss up to this page, so there’s no study guide to write.')
    expect(failureText('invalid', undefined, 'quiz')).toBe(PROBLEM_TEXT.invalid)
    expect(canRetry('invalid')).toBe(false)
  })
})

describe('problemMessage', () => {
  it('names OpenAI and GPT when the question went to OpenAI', () => {
    const problems = Object.keys(PROBLEM_TEXT) as AskProblem[]
    const openai = Object.fromEntries(problems.map((p) => [p, said(p, 'openai')]))
    expect(openai).toEqual({
      ...PROBLEM_TEXT,
      signed_out: 'Sign in and add an OpenAI API key to ask questions about this book.',
      no_key: 'Add an OpenAI API key to ask questions with a GPT model.',
      too_long: 'This book is too long for Ask on OpenAI for now.',
      key_rejected: 'OpenAI rejected your API key. Update it on the API keys page.',
      billing: 'OpenAI couldn’t bill your account. Check your billing and credits on the OpenAI platform.',
      busy: 'OpenAI is busy. Try again in a moment.',
      refusal: 'GPT couldn’t answer that question.',
    })
    for (const p of problems) expect(said(p, 'openai')).not.toMatch(/Anthropic|Claude Console/)
  })

  it('names Gemini when the question went to Gemini', () => {
    const problems = Object.keys(PROBLEM_TEXT) as AskProblem[]
    const gemini = Object.fromEntries(problems.map((p) => [p, said(p, 'gemini')]))
    expect(gemini).toEqual({
      ...PROBLEM_TEXT,
      signed_out: 'Sign in and add a Gemini API key to ask questions about this book.',
      no_key: 'Add a Gemini API key to ask questions with a Gemini model.',
      too_long: 'This book is too long for Ask on Gemini for now.',
      key_rejected: 'Gemini rejected your API key. Update it on the API keys page.',
      billing: 'Gemini couldn’t bill your account. Check your billing in Google AI Studio.',
      busy: 'Gemini is busy. Try again in a moment.',
      refusal: 'Gemini couldn’t answer that question.',
    })
    for (const p of problems) expect(said(p, 'gemini')).not.toMatch(/Anthropic|Claude Console|OpenAI/)
  })

  it('names the reader’s own endpoint and model when the question went there', () => {
    const problems = Object.keys(PROBLEM_TEXT) as AskProblem[]
    const own = Object.fromEntries(problems.map((p) => [p, said(p, 'compatible')]))
    expect(own).toEqual({
      ...PROBLEM_TEXT,
      signed_out: 'Sign in and save your endpoint to ask questions about this book.',
      no_key: 'Save your endpoint on the API keys page to ask questions with it.',
      too_long:
        'That’s more than your endpoint’s model can read at once. Raise its context size on the API keys page, or ask about less.',
      key_rejected: 'Your endpoint rejected your API key. Update it on the API keys page.',
      billing: 'Your endpoint’s provider couldn’t bill your account.',
      busy: 'Your endpoint is busy. Try again in a moment.',
      refusal: 'Your model couldn’t answer that question.',
    })
    for (const p of problems) expect(said(p, 'compatible')).not.toMatch(/Anthropic|Claude Console/)
  })

  it('is Claude’s sentence by default and for Anthropic', () => {
    for (const p of Object.keys(PROBLEM_TEXT) as AskProblem[]) {
      expect(said(p)).toBe(PROBLEM_TEXT[p])
      expect(said(p, 'anthropic')).toBe(PROBLEM_TEXT[p])
    }
  })
})

describe('in another language', () => {
  it('translates every problem for every provider, and the limit with its time', () => {
    const pseudo = testI18n('en-XA')
    const problems = Object.keys(PROBLEM_TEXT) as AskProblem[]
    const texts = (['anthropic', 'openai', 'gemini', 'compatible'] as const).flatMap((provider) =>
      problems.map((p) => pseudo._(problemMessage(p, provider))),
    )
    texts.push(pseudo._(failureMessage('bad_format', undefined, 'flashcards')))
    texts.push(pseudo._(failureMessage('limit', '2026-11-26T15:30:00.000Z', null, 'anthropic', 'en-XA')))
    expect(
      untranslatedWords(texts, [
        'Folio',
        'Anthropic',
        'OpenAI',
        'Gemini',
        'Google',
        'AI',
        'Studio',
        'Claude',
        'GPT',
        'API',
        'AM',
        'PM',
      ]),
    ).toEqual([])
  })

  it('writes the time asking works again in the page’s locale', () => {
    const at = '2026-11-26T15:30:00.000Z'
    const time = new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    expect(english._(failureMessage('limit', at, null, 'anthropic', 'en-US'))).toBe(
      `You’ve asked a lot this hour. Try again at ${time}.`,
    )
  })
})

describe('canRetry', () => {
  it('offers Retry only for a busy Anthropic, a bad format and a failed request; not for too little read', () => {
    const retryable = (Object.keys(PROBLEM_TEXT) as AskProblem[]).filter(canRetry)
    expect(retryable).toEqual(['busy', 'bad_format', 'failed'])
    expect(canRetry('too_little')).toBe(false)
    expect(canRetry('no_prompt')).toBe(false)
  })
})

describe('failureText', () => {
  it('adds when asking works again to the hourly limit', () => {
    const at = new Date(2026, 10, 9, 14, 5).toISOString()
    expect(failureText('limit', at)).toBe('You’ve asked a lot this hour. Try again at 14:05.')
    expect(failureText('limit')).toBe('You’ve asked a lot this hour.')
  })

  it('is the problem’s own sentence otherwise', () => {
    expect(failureText('busy', new Date().toISOString())).toBe('Anthropic is busy. Try again in a moment.')
    expect(failureText('key_rejected')).toBe('Anthropic rejected your API key. Update it on the API keys page.')
    expect(failureText('busy', undefined, null, 'openai')).toBe('OpenAI is busy. Try again in a moment.')
    expect(failureText('limit', undefined, null, 'openai')).toBe('You’ve asked a lot this hour.')
  })

  it('says which kind of answer came back in the wrong format', () => {
    expect(failureText('bad_format', undefined, 'quiz')).toBe('The answer didn’t come back as a quiz. Try again.')
    expect(failureText('bad_format', undefined, 'flashcards')).toBe(
      'The answer didn’t come back as flashcards. Try again.',
    )
    expect(failureText('too_little', undefined, 'flashcards')).toBe(
      'Read a little further first: there isn’t enough on these pages yet to make questions from.',
    )
  })
})
