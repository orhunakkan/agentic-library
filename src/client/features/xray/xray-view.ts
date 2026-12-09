import { failureText } from '~/client/features/ask/ask-problems'
import { timeOfDay } from '~/client/lib/format'
import { type AiProvider, providerName } from '~/shared/lib/ai-models'
import { foldText } from '~/shared/lib/search'
import { XRAY_KINDS, type XrayEntry, type XrayKind, type XrayNote } from '~/shared/xray/contract'
import type { XrayProblem } from './xray-client'

const TITLES: Record<XrayKind, string> = { person: 'People', place: 'Places', term: 'Terms' }

export interface EntryGroup {
  kind: XrayKind
  title: string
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
export function chaptersLabel(missing: readonly number[]): string {
  const first = (missing[0] ?? 0) + 1
  const last = (missing.at(-1) ?? 0) + 1
  return first === last ? `Add chapter ${first}` : `Add chapters ${first}–${last}`
}

/** The problems the tab words with a fixed text; xrayProblemText words the rest itself. */
type FixedProblem = Exclude<XrayProblem, 'key_rejected' | 'billing' | 'busy' | 'unreachable' | 'no_key' | 'stopped'>

const TEXT: Record<FixedProblem, string> = {
  signed_out: 'Sign in to build an X-Ray of this book.',
  not_found: 'X-Ray isn’t available for this book.',
  invalid: 'X-Ray isn’t available for this page.',
  rate: 'You’ve built a lot of X-Ray this hour.',
  too_long: 'This book is too long for X-Ray for now.',
  bad_format: 'A chapter didn’t come back as a list. Try again.',
  failed: 'Couldn’t build X-Ray. Try again.',
  offline: 'X-Ray needs a connection. Try again when you’re back online.',
}

/**
 * What the tab says about a problem. The provider's own problems read as Ask's do, naming the provider; the hourly
 * limit says when to try again.
 */
export function xrayProblemText(problem: XrayProblem, provider: AiProvider, retryAt?: string | null): string {
  switch (problem) {
    case 'key_rejected':
    case 'billing':
    case 'busy':
    case 'unreachable':
      return failureText(problem, undefined, null, provider)
    case 'no_key':
      return provider === 'compatible'
        ? 'Save your endpoint on the API keys page to build X-Ray with it.'
        : `Add an ${providerName(provider)} API key to build X-Ray.`
    case 'stopped':
      return 'Stopped. The chapters built so far are kept.'
    case 'rate':
      return retryAt ? `${TEXT.rate} Try again at ${timeOfDay(retryAt)}.` : TEXT.rate
    default:
      return TEXT[problem]
  }
}
