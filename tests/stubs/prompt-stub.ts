/** What the Anthropic and OpenAI stubs read from Folio's prompts, which the server builds the same for either. */

const asText = (content: unknown) => (typeof content === 'string' ? content : '')

/** The kind of request a reader's message makes, such as a quiz, from its `<request kind>` tag. */
export const requestKind = (last: unknown) => /<request kind="(\w+)">/.exec(asText(last))?.[1]

/** The request kinds that answer with items, each also the name of the JSON schema its answer follows. */
const STUDY_KINDS = ['quiz', 'mixed_quiz', 'flashcards'] as const
export type StudyRequest = (typeof STUDY_KINDS)[number]

export const isStudyRequest = (kind: string | undefined): kind is StudyRequest =>
  (STUDY_KINDS as readonly (string | undefined)[]).includes(kind)

/** The types of a mixed quiz's questions, in the order the request asks for. */
export const MIXED_ORDER = ['choice', 'blank', 'choice', 'blank', 'short'] as const

/** What the reader's last message sent besides the book, as the stubs' answers repeat it after "pages of the book". */
export function sentBesidesTheBook(last: unknown): string {
  const text = asText(last)
  const quoted = text.includes('<passage>') ? ' and the passage you selected' : ''
  const highlights = text.includes('<highlights>')
    ? ` and ${text.match(/<highlight /g)?.length ?? 0} of your highlights`
    : ''
  const kind = requestKind(text)
  const prompt = /<reader-prompt>\n([\s\S]*?)\n<\/reader-prompt>/.exec(text)?.[1]
  const request =
    (kind ? ` Request: ${kind}.` : '') + (prompt === undefined ? '' : ` Prompt: ${[...prompt].slice(0, 40).join('')}.`)
  return `${quoted}${highlights}.${request} `
}

interface TranslationAsk {
  to: string
  text: string
  context: string | null
}

const unescaped = (t: string) => t.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')

/** A translate request's target language, from its instructions, and its text and context, from its one message. */
export function translationAsk(instructions: unknown, message: unknown): TranslationAsk {
  const content = String(message ?? '')
  const text = /<text>\n([\s\S]*?)\n<\/text>/.exec(content)?.[1]
  const context = /<context>\n([\s\S]*?)\n<\/context>/.exec(content)?.[1]
  return {
    to: / \(([\w-]+)\)\. If it is a single word/.exec(String(instructions))?.[1] ?? '',
    text: unescaped(text ?? ''),
    context: context === undefined ? null : unescaped(context),
  }
}

/** The stubs' translation: the text tagged with its language, then, when it came with a context, a Sense line. */
export const translated = ({ to, text, context }: TranslationAsk) =>
  `[${to}] ${text}${context ? `\nSense: ${context.split(/\s+/)[0]}` : ''}`

const PAGE_HEADING = /(?:^|\n)(?:Chapter \d+: [^\n]+, page \d+|Page \d+)\n\n/g

/** The last page sent of the book, from the text of the first message, as its blocks. */
function lastPageBlocks(book: unknown): string[] {
  const text = asText(book)
  const end = text.lastIndexOf('\n</document>')
  const pages = (end < 0 ? text : text.slice(0, end)).split(PAGE_HEADING)
  return (pages.at(-1) ?? '').split('\n\n').filter(Boolean)
}

/** `count` words of the reader's page, from word `from` of its longest block, word for word. */
function wordsOfPage(book: unknown, from: number, count: number): string {
  const longest = lastPageBlocks(book).reduce((a, b) => (b.length > a.length ? b : a), '')
  return longest
    .split(/\s+/)
    .slice(from, from + count)
    .join(' ')
}

/** What the stubs' short question expects. */
export const STUB_EXPECTED = 'What the stub expects.'

/**
 * The stubs' quiz or flashcards in JSON, as GPT and readers' endpoints answer them. Item by item, the quotes are: word
 * for word from the reader's page; the same with its case and spacing changed; a run of ten of its words inside
 * invented ones; and invented words only, which no page has. The four repeat.
 */
export function studyJson(kind: StudyRequest, book: unknown): string {
  const exact = wordsOfPage(book, 2, 12)
  const quotes = [
    exact,
    exact.toUpperCase().replaceAll(' ', '  '),
    `The stub made this up: ${wordsOfPage(book, 4, 10)} and then some`,
    'Words that are not in the book at all, not one of them.',
  ]
  const quote = (i: number) => quotes[i % quotes.length] as string
  const choice = (i: number) => ({
    question: `Stub question ${i + 1}?`,
    choices: [`Right ${i + 1}`, `Wrong A ${i + 1}`, `Wrong B ${i + 1}`, `Wrong C ${i + 1}`],
    answer: 0,
    why: 'The page says so.',
    quote: quote(i),
  })
  if (kind === 'quiz') return JSON.stringify({ questions: Array.from({ length: 5 }, (_, i) => choice(i)) })
  if (kind === 'mixed_quiz') {
    const none = { choices: [], answer: 0, answers: [], points: [], why: 'The page says so.' }
    const questions = MIXED_ORDER.map((type, i) => {
      if (type === 'choice') return { ...none, kind: type, ...choice(i) }
      if (type === 'blank')
        return {
          ...none,
          kind: type,
          question: `Stub blank ${i + 1} is ____.`,
          answers: ['filled', 'full'],
          quote: quote(i),
        }
      const points = ['The first point', 'The second point']
      return {
        ...none,
        kind: type,
        question: `Stub short ${i + 1}?`,
        answers: [STUB_EXPECTED],
        points,
        quote: quote(i),
      }
    })
    return JSON.stringify({ questions })
  }
  return JSON.stringify({
    cards: Array.from({ length: 8 }, (_, i) => ({
      front: `Stub card ${i + 1}: what does the page say?`,
      back: 'What the page says.',
      quote: quote(i),
    })),
  })
}

/** A marker that makes the stubs answer an X-Ray request for the chapter it is in with text that isn't JSON. */
export const XRAY_JUNK = '[xray:junk]'

/** Whether a request's system prompt or instructions are X-Ray's. */
export const isXrayPrompt = (system: unknown) => asText(system).startsWith('You build an index')

/**
 * The stubs' X-Ray answer to one chapter's message, as JSON to XRAY_SCHEMA, or text that isn't JSON when the chapter
 * holds XRAY_JUNK. The chapter's own person comes first, so it is the first name the next part knows, then two entries
 * every chapter shares, so chapters merge, and a term.
 */
export function xrayJson(message: unknown): string {
  const text = asText(message)
  if (text.includes(XRAY_JUNK)) return 'I found these people: Elizabeth, Darcy.'
  const chapter = /^This is chapter (\d+)/.exec(text)?.[1] ?? '?'
  return JSON.stringify({
    entries: [
      { name: `Person of chapter ${chapter}`, kind: 'person', aliases: [], note: `Met in chapter ${chapter}.` },
      { name: 'Elizabeth Bennet', kind: 'person', aliases: ['Lizzy'], note: `Seen in chapter ${chapter}.` },
      { name: 'Netherfield', kind: 'place', aliases: [], note: `Talked of in chapter ${chapter}.` },
      { name: 'entail', kind: 'term', aliases: [], note: `Explained in chapter ${chapter}.` },
    ],
  })
}

/**
 * The files a repository question asks the stubs to read, one round per group: "read: a b | c" reads a and b in the
 * first round, together, and c in the second. Tests ask for reads this way, as a model decides them.
 */
export function wantedReads(question: unknown): string[][] {
  const line = /read: ([^\n]+)/.exec(asText(question))?.[1] ?? ''
  return line
    .split('|')
    .map((group) => group.trim().split(/\s+/).filter(Boolean))
    .filter((group) => group.length)
}

/**
 * The kinds of note request, an article's summary, a quiz answer's mark, and shelves or tags for saved items, told apart
 * by the system prompt each sends.
 */
export type NoteKind = 'read' | 'summary' | 'cards' | 'ask' | 'article' | 'mark' | 'shelves' | 'tags'

/** The name of the schema each kind of note request answers to; a note's summary is plain text. */
export const NOTE_SCHEMAS: Record<Exclude<NoteKind, 'summary'>, string> = {
  read: 'page_text',
  cards: 'note_cards',
  ask: 'note_answer',
  article: 'article_summary',
  mark: 'answer_mark',
  shelves: 'suggestions',
  tags: 'suggestions',
}

/** Which note request a system prompt or instructions belong to, or null when they aren't a note's or an article's. */
export function noteKind(system: unknown): NoteKind | null {
  const text = asText(system)
  if (text.startsWith('You read handwritten notes')) return 'read'
  if (text.startsWith('You summarise a reader’s handwritten note')) return 'summary'
  if (text.startsWith('You make flashcards from a reader’s handwritten note')) return 'cards'
  if (text.startsWith('You answer a reader’s questions about their handwritten note')) return 'ask'
  if (text.startsWith('You summarise an article')) return 'article'
  if (text.startsWith('You mark a reader’s written answer')) return 'mark'
  if (text.startsWith('You suggest shelves')) return 'shelves'
  if (text.startsWith('You suggest tags')) return 'tags'
  return null
}

/** A marker that makes the stubs answer a mark with JSON that isn't its schema when the reader's answer holds it. */
export const MARK_JUNK = '[mark:junk]'

/** The stubs' mark: right for an answer that says "because", with feedback that repeats it, or JSON of another shape. */
function markAnswer(text: string): string {
  const given = unescaped(/<answer>\n([\s\S]*?)\n<\/answer>/.exec(text)?.[1] ?? '')
  if (given.includes(MARK_JUNK)) return JSON.stringify({ grade: 'B' })
  return JSON.stringify({ right: given.includes('because'), feedback: `Stub feedback on “${given}”.` })
}

/** A marker that makes the stubs answer an article's summary with JSON that isn't its schema when its text holds it. */
export const ARTICLE_JUNK = '[article:junk]'

/**
 * The stubs' summary of an article: it names the title it was sent, then suggests the reader's first shelf, in
 * capitals, and one new shelf.
 */
function articleAnswer(text: string): string {
  if (text.includes(ARTICLE_JUNK)) return JSON.stringify({ about: 'An article.' })
  const title = unescaped(/<title>(.*)<\/title>/.exec(text)?.[1] ?? '')
  const shelf = unescaped(/<shelf>(.*)<\/shelf>/.exec(text)?.[1] ?? '')
  return JSON.stringify({
    summary: `Stub summary of “${title}”.`,
    shelves: [...(shelf ? [shelf.toUpperCase()] : []), 'Stub shelf'],
  })
}

/** A marker that makes the stubs answer a batch of saved items with JSON that isn't its schema when one holds it. */
export const ORGANISE_JUNK = '[organise:junk]'

/** The new shelf and the new tag the stubs suggest for the first item of every batch. */
export const STUB_NEW_NAMES = { shelves: 'Stub shelf', tags: 'stubtag' }

/** The stubs' shelves or tags: the first name the reader has, in capitals, for every item, and a new one for the first. */
function suggestionsAnswer(text: string, kind: 'shelves' | 'tags'): string {
  if (text.includes(ORGANISE_JUNK)) return JSON.stringify({ suggestions: 'History, mostly.' })
  const own = unescaped(/<name>(.*)<\/name>/.exec(text)?.[1] ?? '')
  const items = [...text.matchAll(/<item n="(\d+)">/g)].map((match, i) => ({
    n: Number(match[1]),
    names: [...(own ? [own.toUpperCase()] : []), ...(i === 0 ? [STUB_NEW_NAMES[kind]] : [])],
  }))
  return JSON.stringify({ items })
}

/** A marker that makes the stubs answer a note's flashcards or a question with text that isn't JSON when a page holds it. */
export const NOTE_JUNK = '[note:junk]'

/** A marker that makes the stubs answer a note's question at more length than an answer keeps when the question holds it. */
export const NOTE_LONG_ANSWER = '[note:long]'

/**
 * The stubs' answer to a question about a note: it repeats the question and counts the earlier turns, after a <think>
 * block. It names every page sent, the last first and twice, and a page 99 that no note has.
 */
function questionAnswer(text: string): string {
  if (text.includes(NOTE_JUNK)) return 'The note says so.'
  const pages = [...text.matchAll(/<page n="(\d+)">/g)].map((match) => Number(match[1])).reverse()
  const turns = text.match(/<turn>/g)?.length ?? 0
  const question = unescaped(/<question>\n([^<]*)\n<\/question>\s*$/.exec(text)?.[1] ?? '')
  const long = question.includes(NOTE_LONG_ANSWER) ? '😀'.repeat(9_000) : ''
  const answer = `Stub answer to “${question}” after ${turns} turns.${long}`
  return `<think>Let me look at {the pages}.</think>${JSON.stringify({ answer, pages: [...pages, pages[0], 99] })}`
}

/** A page of handwriting longer than a page's text may be: 200 lines of 36 characters and a line break. */
export const NOTE_LONG_TEXT = Array.from(
  { length: 200 },
  (_, i) => `Line ${String(i + 1).padStart(4, '0')} of a long handwritten page`,
).join('\n')

/**
 * The stubs' answer to a note request, an article's summary or shelves and tags. A read sees "Stub handwriting" when an image came with it and nothing when none
 * did; a summary counts the pages sent; cards are three within the limits and one whose front is too long, or text that
 * isn't JSON when a page holds NOTE_JUNK.
 */
export function noteAnswer(kind: NoteKind, { image, text }: { image: boolean; text: string }): string {
  if (kind === 'read') return JSON.stringify({ seen: image, text: image ? 'Stub handwriting' : '' })
  if (kind === 'summary') return `Stub summary of ${text.match(/<page n="/g)?.length ?? 0} pages.\n\n- Stub point`
  if (kind === 'ask') return questionAnswer(text)
  if (kind === 'article') return articleAnswer(text)
  if (kind === 'mark') return markAnswer(text)
  if (kind === 'shelves' || kind === 'tags') return suggestionsAnswer(text, kind)
  if (text.includes(NOTE_JUNK)) return 'Here are some cards: what is supply? what is demand?'
  return JSON.stringify({
    cards: [
      ...Array.from({ length: 3 }, (_, i) => ({ front: `Stub note card ${i + 1}?`, back: `Stub answer ${i + 1}.` })),
      { front: `${'Too long '.repeat(30)}?`, back: 'Dropped.' },
    ],
  })
}
