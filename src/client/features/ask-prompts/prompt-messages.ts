import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import {
  type AppliesTo,
  MAX_ASK_PROMPTS,
  PROMPT_INSTRUCTION_MAX,
  PROMPT_NAME_MAX,
  type PromptReason,
} from '~/shared/ask-prompts/prompts'
import { intlLocale } from '~/shared/i18n/intl-locale'

export const PROMPTS_INTRO = msg`Your own requests for Ask the book, run from the Your prompts menu in the Ask panel. Each one is sent to Anthropic, OpenAI or Google with the book’s text on your own key, as a question you type is.`

export const EMPTY_TEXT = msg`You haven’t saved a prompt yet. Start from one of these, or write your own.`

export type PromptProblem =
  | Exclude<PromptReason, 'applies_to'>
  | 'exists'
  | 'quota'
  | 'not_found'
  | 'signed_out'
  | 'failed'

/** Why a prompt wasn't kept, naming it when it clashes with one of the reader's own; translated where it's shown. */
export function promptProblemText(problem: PromptProblem, name = ''): MessageDescriptor {
  switch (problem) {
    case 'name_empty':
      return msg`Give the prompt a name.`
    case 'name_too_long': {
      const max = PROMPT_NAME_MAX
      return msg`${plural(max, { one: 'Keep the name to # character.', other: 'Keep the name to # characters.' })}`
    }
    case 'instruction_empty':
      return msg`Write what the prompt should ask.`
    case 'instruction_too_long': {
      const max = PROMPT_INSTRUCTION_MAX
      return msg`${plural(max, { one: 'Keep the prompt to # character.', other: 'Keep the prompt to # characters.' })}`
    }
    case 'reserved':
      return msg`A prompt can’t contain the text “<reader-prompt”.`
    case 'exists':
      return msg`You already have a prompt called “${name}”. Pick another name.`
    case 'quota': {
      const max = MAX_ASK_PROMPTS
      return msg`${plural(max, {
        one: 'You have # prompt, the most an account can keep. Delete it to add another.',
        other: 'You have # prompts, the most an account can keep. Delete one to add another.',
      })}`
    }
    case 'not_found':
      return msg`That prompt isn’t there any more. It may have been deleted on another device.`
    case 'signed_out':
      return msg`Sign in again to change your prompts.`
    case 'failed':
      return msg`Couldn’t save the prompt. Try again.`
  }
}

/** How many prompts the reader has, out of the most an account keeps. */
export function countText(count: number): MessageDescriptor {
  const max = MAX_ASK_PROMPTS
  return msg`${plural(max, { one: `${count} of # prompt`, other: `${count} of # prompts` })}`
}

export const COUNTER_FROM = 1_800

/** How long a prompt's instruction is, out of the most it may be, with numbers written as `locale` writes them. */
export function counterText(length: number, locale: string): MessageDescriptor {
  const format = new Intl.NumberFormat(intlLocale(locale))
  const used = format.format(length)
  const max = format.format(PROMPT_INSTRUCTION_MAX)
  return msg`${used} of ${max}`
}

/** What a prompt runs on, as its card says it. */
export const appliesToText = (appliesTo: AppliesTo): MessageDescriptor =>
  appliesTo === 'passage' ? msg`On a passage you select` : msg`On the pages you’ve read`

export const APPLIES_TO_CHOICES: readonly { value: AppliesTo; label: MessageDescriptor; hint: MessageDescriptor }[] = [
  {
    value: 'pages',
    label: msg`The pages I’ve read`,
    hint: msg`Like Summarise: the book up to your page, or the whole book with the switch on.`,
  },
  {
    value: 'passage',
    label: msg`A passage I select`,
    hint: msg`Like Explain: shows after Ask about this on a passage.`,
  },
]

export type PromptStatus = 'saved' | 'deleted' | 'moved-up' | 'moved-down'

/** The line a screen reader hears after a change to the prompt called `name`. */
export function statusText(status: PromptStatus, name: string): MessageDescriptor {
  switch (status) {
    case 'saved':
      return msg`Saved “${name}”.`
    case 'deleted':
      return msg`Deleted “${name}”.`
    case 'moved-up':
      return msg`Moved “${name}” up.`
    case 'moved-down':
      return msg`Moved “${name}” down.`
  }
}

export const deleteQuestion = (name: string): MessageDescriptor =>
  msg`Delete the prompt “${name}”? Nothing else changes.`

/** A move button's label: a whole sentence for each direction. */
export const moveLabel = (name: string, direction: 'up' | 'down'): MessageDescriptor =>
  direction === 'up' ? msg`Move “${name}” up` : msg`Move “${name}” down`
