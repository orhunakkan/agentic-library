import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { AppliesTo } from './prompts.ts'

/**
 * A prompt the Prompts page offers a reader with none of their own. Its name and instruction are shown on the page and
 * copied into the form when the reader uses it, so they're translated: what the reader saves is then their own prompt.
 */
export interface StarterPrompt {
  key: string
  name: MessageDescriptor
  appliesTo: AppliesTo
  instruction: MessageDescriptor
}

export const STARTER_PROMPTS: readonly StarterPrompt[] = [
  {
    key: 'explain-like-im-new',
    name: msg`Explain like I'm new`,
    appliesTo: 'passage',
    instruction: msg`Explain this passage as if I'm completely new to the subject and to the book. Use everyday words, give one short example or comparison, and say what any technical term means the first time it comes up.`,
  },
  {
    key: 'whos-who-so-far',
    name: msg`Who's who so far`,
    appliesTo: 'pages',
    instruction: msg`List the people who have come up so far (or, in a non-fiction book, the main ideas and terms), each with one line on who or what they are and how they connect. Use only the pages I've read.`,
  },
  {
    key: 'find-the-argument',
    name: msg`Find the argument`,
    appliesTo: 'passage',
    instruction: msg`What is this passage arguing or claiming? Give the main point in one sentence, then the reasons or evidence it gives, then any assumption it rests on.`,
  },
  {
    key: 'questions-to-think-about',
    name: msg`Questions to think about`,
    appliesTo: 'pages',
    instruction: msg`Give me three open questions to think about from the chapter so far: questions with no single right answer, about the choices, ideas or themes in it.`,
  },
]

export const starterKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
