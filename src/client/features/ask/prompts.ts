import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { AskPromptChoice } from '~/shared/ask-prompts/prompts'

export function promptsFor(prompts: readonly AskPromptChoice[], hasQuote: boolean): AskPromptChoice[] {
  return prompts.filter((p) => p.appliesTo === (hasQuote ? 'passage' : 'pages'))
}

/** The heading over the reader's prompts in the Your prompts menu: those for a passage, or for the pages read. */
export const menuHeading = (hasQuote: boolean): MessageDescriptor =>
  hasQuote ? msg`For this passage` : msg`For the pages you’ve read`

/** The line under the suggestions for a reader with no prompts saved, before its link to Your prompts. */
export const PROMPTS_HINT = msg`Save your own prompts, like “Explain like I’m new”, to run here.`
