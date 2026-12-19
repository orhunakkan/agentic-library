import {
  type CompiledMessage,
  type CompiledMessageToken,
  compileMessageOrThrow,
} from '@lingui/message-utils/compileMessage'

/**
 * The checks a translation passes before it goes into a catalogue: `pnpm i18n:fill` refuses one that fails, and
 * `tests/repo/i18n-translations.test.ts` fails on one already there. Each problem is a sentence a translator can act
 * on. Plain Node runs this file, so it imports no Lingui macro.
 */

/** The kinds of argument a message holds, by name: plain, plural, select, a number or a date. */
type Arguments = Map<string, string>

/** A plural argument's forms, as one message spells them, and the kind of plural it is. */
interface Plural {
  name: string
  ordinal: boolean
  forms: string[]
}

/** A branch of text: the message itself, or one form of a plural or select, with the tags its text holds. */
interface Branch {
  label: string | null
  text: string
}

/** A select argument's forms, as one message spells them. */
interface Select {
  name: string
  forms: string[]
}

interface Parts {
  arguments: Arguments
  plurals: Plural[]
  selects: Select[]
  branches: Branch[]
}

const isChoices = (format: unknown): format is Record<string, CompiledMessage> =>
  typeof format === 'object' && format !== null

/** The arguments, plurals and branches of a compiled message, the plural and select forms' own included. */
function partsOf(message: CompiledMessage): Parts {
  const parts: Parts = { arguments: new Map(), plurals: [], selects: [], branches: [] }
  const walk = (tokens: CompiledMessage, label: string | null) => {
    let text = ''
    for (const token of tokens as CompiledMessageToken[]) {
      if (typeof token === 'string') {
        text += token
        continue
      }
      const [name, type, format] = token
      if (!parts.arguments.has(name)) parts.arguments.set(name, type ?? 'plain')
      if (!isChoices(format)) continue
      const forms = Object.keys(format).filter((key) => key !== 'offset')
      if (type === 'plural' || type === 'selectordinal')
        parts.plurals.push({ name, ordinal: type === 'selectordinal', forms })
      if (type === 'select') parts.selects.push({ name, forms })
      for (const form of forms) walk(format[form] as CompiledMessage, form)
    }
    parts.branches.push({ label, text })
  }
  walk(message, null)
  return parts
}

const TAG = /<(\/?)(\d+)(\/?)>/g

/** Each tag a text holds, as `<0>` for a pair, whichever end, and `<0/>` for one that closes itself. */
const tagsIn = (text: string): string[] =>
  [...text.matchAll(TAG)].map(([, , number, self]) => (self ? `<${number}/>` : `<${number}>`))

/** The tags a branch opens and doesn't close, or closes without opening. */
function unclosedIn(text: string): string[] {
  const open: string[] = []
  const unclosed: string[] = []
  for (const [, closing, number, self] of text.matchAll(TAG)) {
    if (self) continue
    if (!closing) open.push(number ?? '')
    else if (open.at(-1) === number) open.pop()
    else unclosed.push(`<${number}>`)
  }
  return [...open.map((number) => `<${number}>`), ...unclosed]
}

/** The plural categories `locale` uses for the whole numbers 0 to 999, and all those it has. */
function categoriesOf(locale: string, ordinal: boolean): { needed: Set<string>; allowed: Set<string> } {
  const rules = new Intl.PluralRules(locale, { type: ordinal ? 'ordinal' : 'cardinal' })
  const needed = new Set<string>()
  for (let n = 0; n < 1000; n++) needed.add(rules.select(n))
  return { needed, allowed: new Set(rules.resolvedOptions().pluralCategories) }
}

/** An exact form, `=0` in ICU, which Lingui compiles to its number alone. */
const isExact = (form: string) => /^\d+$/.test(form)

function argumentProblems(source: Arguments, translation: Arguments): string[] {
  const problems: string[] = []
  for (const [name, type] of source) {
    const theirs = translation.get(name)
    if (theirs === undefined) problems.push(`The argument {${name}} is missing.`)
    else if (theirs !== type) problems.push(`The argument {${name}} is a ${type} in the English, and ${theirs} here.`)
  }
  for (const name of translation.keys())
    if (!source.has(name)) problems.push(`The argument {${name}} isn’t in the English.`)
  return problems
}

/** How often each tag appears in the branch that has it most, both ends of a pair counted once. */
function tagCounts(branches: Branch[]): Map<string, number> {
  const most = new Map<string, number>()
  for (const branch of branches) {
    const here = new Map<string, number>()
    for (const tag of tagsIn(branch.text)) here.set(tag, (here.get(tag) ?? 0) + 1)
    for (const [tag, count] of here) {
      const times = tag.endsWith('/>') ? count : count / 2
      most.set(tag, Math.max(most.get(tag) ?? 0, Math.ceil(times)))
    }
  }
  return most
}

const timesText = (count: number) => (count === 1 ? 'once' : `${count} times`)

function tagProblems(source: Branch[], translation: Branch[]): string[] {
  const ours = tagCounts(source)
  const theirs = tagCounts(translation)
  const problems = [
    ...[...ours.keys()].filter((tag) => !theirs.has(tag)).map((tag) => `The tag ${tag} is missing.`),
    ...[...theirs.keys()].filter((tag) => !ours.has(tag)).map((tag) => `The tag ${tag} isn’t in the English.`),
  ]
  for (const [tag, count] of theirs) {
    const english = ours.get(tag)
    if (english !== undefined && count > english)
      problems.push(`The tag ${tag} appears ${timesText(count)}, and ${timesText(english)} in the English.`)
  }
  for (const branch of translation)
    for (const tag of new Set(unclosedIn(branch.text)))
      problems.push(
        branch.label === null
          ? `The tag ${tag} isn’t closed.`
          : `The tag ${tag} isn’t closed in the branch “${branch.label}”.`,
      )
  return problems
}

function checkPlural(plural: Plural, source: Plural[], locale: string): string[] {
  const { needed, allowed } = categoriesOf(locale, plural.ordinal)
  const exact = new Set(source.filter((ours) => ours.name === plural.name).flatMap((ours) => ours.forms))
  const problems: string[] = []
  for (const form of needed) {
    if (!plural.forms.includes(form))
      problems.push(`The plural {${plural.name}} lacks the “${form}” form, which ${locale} uses.`)
  }
  for (const form of plural.forms) {
    const exactForm = isExact(form)
    if (exactForm && !exact.has(form))
      problems.push(`The plural {${plural.name}} has an exact form “=${form}” that the English doesn’t.`)
    else if (!exactForm && !allowed.has(form))
      problems.push(`The plural {${plural.name}} has a “${form}” form, which ${locale} doesn’t use.`)
  }
  return problems
}

function pluralProblems(source: Plural[], translation: Plural[], locale: string): string[] {
  return translation.flatMap((plural) => checkPlural(plural, source, locale))
}

function selectProblems(source: Select[], translation: Select[]): string[] {
  const problems: string[] = []
  for (const select of translation) {
    const english = source.find((ours) => ours.name === select.name)
    if (!english) continue
    for (const form of english.forms)
      if (!select.forms.includes(form)) problems.push(`The select {${select.name}} lacks the “${form}” form.`)
    for (const form of select.forms)
      if (!english.forms.includes(form))
        problems.push(`The select {${select.name}} has a “${form}” form the English doesn’t.`)
  }
  return problems
}

function spaceProblems(source: string, translation: string): string[] {
  const problems: string[] = []
  const ends = [
    ['start', /^\s/],
    ['end', /\s$/],
  ] as const
  for (const [end, space] of ends) {
    const ours = space.test(source)
    const theirs = space.test(translation)
    if (ours && !theirs) problems.push(`The space at the ${end} is lost.`)
    if (!ours && theirs) problems.push(`A space is added at the ${end}.`)
  }
  return problems
}

function germanQuoteProblems(translation: string): string[] {
  const problems: string[] = []
  if (translation.includes('”')) problems.push('German closes a quotation with “, not ”.')
  const count = (mark: string) => translation.split(mark).length - 1
  if (count('„') !== count('“')) problems.push('The „ and “ don’t pair up.')
  return problems
}

/**
 * What is wrong with `translation`, in `locale`, of the English message `source`, both in ICU as the catalogue holds
 * them; nothing when it's fine. An empty translation isn't checked: it's one not yet written.
 */
export function problemsWith(source: string, translation: string, locale: string): string[] {
  let theirs: Parts
  try {
    theirs = partsOf(compileMessageOrThrow(translation))
  } catch (error) {
    return [`The ICU doesn’t parse: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`]
  }
  const ours = partsOf(compileMessageOrThrow(source))
  return [
    ...argumentProblems(ours.arguments, theirs.arguments),
    ...tagProblems(ours.branches, theirs.branches),
    ...pluralProblems(ours.plurals, theirs.plurals, locale),
    ...selectProblems(ours.selects, theirs.selects),
    ...spaceProblems(source, translation),
    ...(source.includes('Folio') && !translation.includes('Folio') ? ['“Folio” is lost.'] : []),
    ...(locale === 'de' || locale.startsWith('de-') ? germanQuoteProblems(translation) : []),
  ]
}
