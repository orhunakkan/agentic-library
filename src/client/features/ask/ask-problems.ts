import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'
import type { AiProvider } from '~/shared/lib/ai-models'
import type { AskAction, AskProblem } from './ask-client'

/** Why there is no answer, as Ask says it when the question went to Anthropic. */
export const PROBLEM_MESSAGES: Record<AskProblem, MessageDescriptor> = {
  signed_out: msg`Sign in and add an Anthropic API key to ask questions about this book.`,
  no_key: msg`Add an Anthropic API key to ask questions.`,
  not_found: msg`Couldn’t get an answer. Try again.`,
  no_prompt: msg`That prompt isn’t there any more. It may have been deleted on another device.`,
  invalid: msg`Couldn’t get an answer. Try again.`,
  too_little: msg`Read a little further first: there isn’t enough on these pages yet to make questions from.`,
  too_early: msg`Listen a little further first: there isn’t enough of the book yet to answer from.`,
  no_text: msg`Folio doesn’t have this audiobook’s words up to this moment yet.`,
  limit: msg`You’ve asked a lot this hour.`,
  too_long: msg`This book is too long for Ask for now.`,
  key_rejected: msg`Anthropic rejected your API key. Update it on the API keys page.`,
  billing: msg`Anthropic couldn’t bill your account. Check your plan or credits in the Claude Console.`,
  busy: msg`Anthropic is busy. Try again in a moment.`,
  bad_format: msg`The answer didn’t come back as a quiz. Try again.`,
  refusal: msg`Claude couldn’t answer that question.`,
  unreachable: msg`Folio couldn’t reach your endpoint. Check that it’s running and that this server can reach it.`,
  failed: msg`Couldn’t get an answer. Try again.`,
}

/** What changes when the question went to OpenAI: every sentence that names the provider or its models. */
const OPENAI_MESSAGES: Partial<Record<AskProblem, MessageDescriptor>> = {
  signed_out: msg`Sign in and add an OpenAI API key to ask questions about this book.`,
  no_key: msg`Add an OpenAI API key to ask questions with a GPT model.`,
  too_long: msg`This book is too long for Ask on OpenAI for now.`,
  key_rejected: msg`OpenAI rejected your API key. Update it on the API keys page.`,
  billing: msg`OpenAI couldn’t bill your account. Check your billing and credits on the OpenAI platform.`,
  busy: msg`OpenAI is busy. Try again in a moment.`,
  refusal: msg`GPT couldn’t answer that question.`,
}

/** What changes when the question went to Gemini: every sentence that names the provider or its models. */
const GEMINI_MESSAGES: Partial<Record<AskProblem, MessageDescriptor>> = {
  signed_out: msg`Sign in and add a Gemini API key to ask questions about this book.`,
  no_key: msg`Add a Gemini API key to ask questions with a Gemini model.`,
  too_long: msg`This book is too long for Ask on Gemini for now.`,
  key_rejected: msg`Gemini rejected your API key. Update it on the API keys page.`,
  billing: msg`Gemini couldn’t bill your account. Check your billing in Google AI Studio.`,
  busy: msg`Gemini is busy. Try again in a moment.`,
  refusal: msg`Gemini couldn’t answer that question.`,
}

/** What changes when the question went to the reader's own endpoint: it is theirs, and so is its model. */
const COMPATIBLE_MESSAGES: Partial<Record<AskProblem, MessageDescriptor>> = {
  signed_out: msg`Sign in and save your endpoint to ask questions about this book.`,
  no_key: msg`Save your endpoint on the API keys page to ask questions with it.`,
  too_long: msg`That’s more than your endpoint’s model can read at once. Raise its context size on the API keys page, or ask about less.`,
  key_rejected: msg`Your endpoint rejected your API key. Update it on the API keys page.`,
  billing: msg`Your endpoint’s provider couldn’t bill your account.`,
  busy: msg`Your endpoint is busy. Try again in a moment.`,
  refusal: msg`Your model couldn’t answer that question.`,
}

const PROVIDER_MESSAGES: Record<AiProvider, Partial<Record<AskProblem, MessageDescriptor>>> = {
  anthropic: {},
  openai: OPENAI_MESSAGES,
  gemini: GEMINI_MESSAGES,
  compatible: COMPATIBLE_MESSAGES,
}

/** Why there is no answer, naming the provider the question went to; translated where it's shown. */
export function problemMessage(problem: AskProblem, provider: AiProvider = 'anthropic'): MessageDescriptor {
  return PROVIDER_MESSAGES[provider][problem] ?? PROBLEM_MESSAGES[problem]
}

const RETRYABLE: readonly AskProblem[] = ['busy', 'bad_format', 'failed']

export const canRetry = (problem: AskProblem) => RETRYABLE.includes(problem)

/**
 * Why an answer failed, as its turn says it: the problem, and after the hourly limit when asking works again, as
 * `locale` writes a time (14:05 in English).
 */
export function failureMessage(
  problem: AskProblem,
  retryAt?: string,
  action?: AskAction | null,
  provider: AiProvider = 'anthropic',
  locale: string = SOURCE_LOCALE,
): MessageDescriptor {
  if (problem === 'bad_format' && action === 'flashcards')
    return msg`The answer didn’t come back as flashcards. Try again.`
  if (problem === 'invalid' && action === 'guide')
    return msg`There’s nothing you still miss up to this page, so there’s no study guide to write.`
  if (problem !== 'limit' || !retryAt) return problemMessage(problem, provider)
  const time = new Date(retryAt).toLocaleTimeString(intlLocale(locale), { hour: '2-digit', minute: '2-digit' })
  return msg`You’ve asked a lot this hour. Try again at ${time}.`
}
