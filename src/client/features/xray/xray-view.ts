import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { failureMessage } from '~/client/features/ask/ask-problems'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'
import type { AiProvider } from '~/shared/lib/ai-models'
import { foldText } from '~/shared/lib/search'
import { XRAY_KINDS, type XrayEntry, type XrayKind, type XrayNote } from '~/shared/xray/contract'
import type { XrayProblem } from './xray-client'

const TITLES: Record<XrayKind, MessageDescriptor> = {
  person: msg`People`,
  place: msg`Places`,
  term: msg({ message: 'Terms', context: 'x-ray: words and ideas a book uses' }),
}

export interface EntryGroup {
  kind: XrayKind
  title: MessageDescriptor
  entries: XrayEntry[]
}

/** The entries whose name or an alias holds `filter`, folded, as People, Places and Terms; empty groups left out. */
export function groupEntries(entries: readonly XrayEntry[], filter: string): EntryGroup[] {
  const wanted = foldText(filter)
  const shown = wanted
    ? entries.filter((e) => [e.name, ...e.aliases].some((name) => foldText(name).includes(wanted)))
    : entries
  return XRAY_KINDS.map((kind) => ({
    kind,
    title: TITLES[kind],
    entries: shown.filter((e) => e.kind === kind),
  })).filter((group) => group.entries.length > 0)
}

/** The note from the latest chapter the reader may see. */
export const latestNote = (entry: XrayEntry): XrayNote => entry.notes.at(-1) as XrayNote

/** The button that builds the missing chapters, numbered from 1: "Add chapter 3", or "Add chapters 3–5". */
export function chaptersLabel(missing: readonly number[]): MessageDescriptor {
  const first = (missing[0] ?? 0) + 1
  const last = (missing.at(-1) ?? 0) + 1
  return first === last ? msg`Add chapter ${first}` : msg`Add chapters ${first}–${last}`
}

/** The problems the tab words with a fixed text; xrayProblemText words the rest itself. */
type FixedProblem = Exclude<XrayProblem, 'key_rejected' | 'billing' | 'busy' | 'unreachable' | 'no_key' | 'stopped'>

const TEXT: Record<FixedProblem, MessageDescriptor> = {
  signed_out: msg`Sign in to build an X-Ray of this book.`,
  not_found: msg`X-Ray isn’t available for this book.`,
  invalid: msg`X-Ray isn’t available for this page.`,
  rate: msg`You’ve built a lot of X-Ray this hour.`,
  too_long: msg`This book is too long for X-Ray for now.`,
  bad_format: msg`A chapter didn’t come back as a list. Try again.`,
  failed: msg`Couldn’t build X-Ray. Try again.`,
  offline: msg`X-Ray needs a connection. Try again when you’re back online.`,
}

/** Who to add a key for, as a whole sentence for each provider. */
const NO_KEY: Record<AiProvider, MessageDescriptor> = {
  anthropic: msg`Add an Anthropic API key to build X-Ray.`,
  openai: msg`Add an OpenAI API key to build X-Ray.`,
  gemini: msg`Add a Gemini API key to build X-Ray.`,
  compatible: msg`Save your endpoint on the API keys page to build X-Ray with it.`,
}

/**
 * What the tab says about a problem, translated where it's shown. The provider's own problems read as Ask's do, naming
 * the provider; the hourly limit says when to try again, as `locale` writes a time.
 */
export function xrayProblemText(
  problem: XrayProblem,
  provider: AiProvider,
  retryAt?: string | null,
  locale: string = SOURCE_LOCALE,
): MessageDescriptor {
  switch (problem) {
    case 'key_rejected':
    case 'billing':
    case 'busy':
    case 'unreachable':
      return failureMessage(problem, undefined, null, provider)
    case 'no_key':
      return NO_KEY[provider]
    case 'stopped':
      return msg`Stopped. The chapters built so far are kept.`
    case 'rate': {
      if (!retryAt) return TEXT.rate
      const time = new Date(retryAt).toLocaleTimeString(intlLocale(locale), { hour: '2-digit', minute: '2-digit' })
      return msg`You’ve built a lot of X-Ray this hour. Try again at ${time}.`
    }
    default:
      return TEXT[problem]
  }
}

/** An entry as a report of it sends it: its name, its other names, and each chapter's note. */
export function entryText({ name, aliases, notes }: XrayEntry): string {
  const heading = aliases.length > 0 ? `${name} (${aliases.join(', ')})` : name
  return [heading, ...notes.map(({ note }) => note)].join('\n\n')
}
