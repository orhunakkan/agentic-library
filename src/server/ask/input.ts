import { isPromptId } from '~/shared/ask-prompts/prompts'
import { type PagePosition, parsePosition } from '~/shared/content/position'
import { cleanText } from '~/shared/import/blocks'
import { codePointCount } from '~/shared/lib/code-point-count'
import { isInt, isObject, isOneOf, only } from '~/shared/lib/json-shape'
import { isUuid } from '~/shared/uuid'

export const QUESTION_MAX = 2_000
export const QUOTE_MAX = 1_000
export const HISTORY_TURNS_MAX = 10
export const HISTORY_CHARS_MAX = 16_000

export const ASK_ACTIONS = ['explain', 'summary', 'recap', 'define', 'quiz', 'flashcards', 'guide'] as const
export type AskAction = (typeof ASK_ACTIONS)[number]

const isAction = (value: unknown): value is AskAction => isOneOf(value, ASK_ACTIONS)

const ABOUT_THE_PAGES: readonly AskAction[] = ['summary', 'recap', 'quiz', 'flashcards', 'guide']

export const isStudyAction = (action: AskAction | null): action is 'quiz' | 'flashcards' =>
  action === 'quiz' || action === 'flashcards'

export interface AskTurn {
  role: 'user' | 'assistant'
  text: string
}

export interface AskInput {
  position: PagePosition
  wholeBook: boolean
  question: string
  quote: string | null
  history: AskTurn[]
  highlights: boolean
  action: AskAction | null
  prompt: string | null
  spoken: boolean
  /** Asked in a spoken conversation, whose answers are kept short. Only with `spoken`. */
  conversation: boolean
  /** Tutor mode: lead the reader to the answer with questions and hints. Never with an action. */
  tutor: boolean
  /** The id of the quiz result a quiz follows up, on what the reader missed in it. Only with `quiz`. */
  followUp: string | null
  /** A quiz of three types of question. A tab open since before there were others leaves it out. Only with `quiz`. */
  mixed: boolean
}

export const clean = (text: string) => cleanText(text, true).trim()

/** A conversation's earlier turns, as a question sends them: at most HISTORY_TURNS_MAX, HISTORY_CHARS_MAX in all. */
export function parseHistory(value: unknown): AskTurn[] | null {
  if (!Array.isArray(value) || value.length > HISTORY_TURNS_MAX) return null
  const turns: AskTurn[] = []
  let total = 0
  for (const turn of value) {
    if (!isObject(turn) || !only(turn, ['role', 'text'])) return null
    if ((turn.role !== 'user' && turn.role !== 'assistant') || typeof turn.text !== 'string') return null
    const text = clean(turn.text)
    if (!text) return null
    total += codePointCount(text)
    turns.push({ role: turn.role, text })
  }
  return total <= HISTORY_CHARS_MAX ? turns : null
}

/** The question and the passage it quotes, cleaned and within their limits, or null. A missing quote is ''. */
export function parseQuestionAndQuote(value: Record<string, unknown>): { question: string; quote: string } | null {
  if (typeof value.question !== 'string') return null
  const question = clean(value.question)
  if (!question || codePointCount(question) > QUESTION_MAX) return null
  if (value.quote !== null && value.quote !== undefined && typeof value.quote !== 'string') return null
  const quote = typeof value.quote === 'string' ? clean(value.quote) : ''
  if (codePointCount(quote) > QUOTE_MAX) return null
  return { question, quote }
}

/** What the player's own buttons ask for: what was just said, and a recap or the chapter's summary up to there. */
const LISTENING_ACTIONS = ['explain', 'recap', 'summary'] as const

/** A question from the audiobook player, asked at a place in an audio chapter. */
export interface ListeningAskInput
  extends Pick<AskInput, 'question' | 'history' | 'spoken' | 'conversation' | 'tutor'> {
  /** The audio chapter's position, as the player's episodes are named. */
  episode: string
  positionMs: number
  action: (typeof LISTENING_ACTIONS)[number] | null
}

/** Reads an optional flag that may only be omitted or `true`. */
function optionalTrue(value: unknown): boolean | null {
  if (value === undefined) return false
  return value === true ? true : null
}

/** Reads the optional `spoken`, `conversation` and `tutor` flags and checks whether they are allowed here. */
function parseVoiceAndTutorFlags(
  value: Record<string, unknown>,
  { allowSpoken, allowTutor }: { allowSpoken: boolean; allowTutor: boolean },
): Pick<AskInput, 'spoken' | 'conversation' | 'tutor'> | null {
  const spoken = optionalTrue(value.spoken)
  if (spoken === null || (spoken && !allowSpoken)) return null
  const conversation = optionalTrue(value.conversation)
  if (conversation === null || (conversation && !spoken)) return null
  const tutor = optionalTrue(value.tutor)
  if (tutor === null || (tutor && !allowTutor)) return null
  return { spoken, conversation, tutor }
}

/** Whether an action fits the quote, highlights and whole-book switches sent alongside it. */
function isValidActionCombination(
  action: AskAction | null,
  { quote, highlights, wholeBook }: { quote: string; highlights: boolean; wholeBook: boolean },
): boolean {
  if (!action) return true
  if ((action === 'explain' || action === 'define') && !quote) return false
  if (ABOUT_THE_PAGES.includes(action) && quote) return false
  if (highlights) return false
  /** A study guide goes no further than the reader, whatever the whole-book switch says. */
  if (action === 'guide' && wholeBook) return false
  return true
}

/** Reads the quiz-only `followUp` and `mixed` options. */
function parseQuizExtras(
  value: Record<string, unknown>,
  action: AskAction | null,
): Pick<AskInput, 'followUp' | 'mixed'> | null {
  const followUp = typeof value.followUp === 'string' ? value.followUp.toLowerCase() : null
  if (value.followUp !== undefined && (!followUp || !isUuid(followUp) || action !== 'quiz')) return null
  const mixed = optionalTrue(value.mixed)
  if (mixed === null || (mixed && action !== 'quiz')) return null
  return { followUp, mixed }
}

/**
 * A question from the player. It takes no passage, as the server supplies the one just heard, and none of what belongs
 * to a page of a text book: the whole-book switch, highlights, saved prompts, lookups and quizzes.
 */
export function parseListeningAsk(value: unknown): ListeningAskInput | null {
  if (!isObject(value)) return null
  if (!only(value, ['episode', 'positionMs', 'question', 'history', 'action', 'spoken', 'conversation', 'tutor']))
    return null
  const { episode, positionMs } = value
  if (typeof episode !== 'string' || !/^\d{1,4}$/.test(episode)) return null
  if (!isInt(positionMs, 0, Number.MAX_SAFE_INTEGER)) return null
  const asked = parseQuestionAndQuote(value)
  const history = parseHistory(value.history ?? [])
  if (!asked || !history) return null
  if (value.action !== undefined && !isOneOf(value.action, LISTENING_ACTIONS)) return null
  const action = value.action ?? null
  const flags = parseVoiceAndTutorFlags(value, { allowSpoken: !action, allowTutor: !action })
  if (!flags) return null
  return {
    episode,
    positionMs,
    question: asked.question,
    history,
    action,
    ...flags,
  }
}

/** What the audit event says of how a question was asked. */
export const askedAloud = ({
  spoken,
  conversation,
}: Pick<AskInput, 'spoken' | 'conversation'>): Record<string, unknown> => ({
  ...(spoken ? { spoken: true } : {}),
  ...(conversation ? { conversation: true } : {}),
})

export function parseAskInput(value: unknown): AskInput | null {
  if (
    !isObject(value) ||
    !only(value, [
      'position',
      'wholeBook',
      'question',
      'quote',
      'history',
      'highlights',
      'action',
      'prompt',
      'spoken',
      'conversation',
      'tutor',
      'followUp',
      'mixed',
    ])
  )
    return null
  const where = parsePosition(value.position)
  if (!where || typeof value.wholeBook !== 'boolean') return null
  const asked = parseQuestionAndQuote(value)
  if (!asked) return null
  const { question, quote } = asked
  const turns = parseHistory(value.history ?? [])
  if (!turns) return null
  if (value.highlights !== undefined && typeof value.highlights !== 'boolean') return null
  const highlights = value.highlights === true
  if (value.action !== undefined && !isAction(value.action)) return null
  const action = isAction(value.action) ? value.action : null
  if (!isValidActionCombination(action, { quote, highlights, wholeBook: value.wholeBook })) return null
  if (value.prompt !== undefined && !isPromptId(value.prompt)) return null
  const prompt = typeof value.prompt === 'string' ? value.prompt : null
  if (prompt && (action || highlights)) return null
  const flags = parseVoiceAndTutorFlags(value, { allowSpoken: !action && !prompt && !highlights, allowTutor: !action })
  if (!flags) return null
  const quizExtras = parseQuizExtras(value, action)
  if (!quizExtras) return null
  return {
    position: where,
    wholeBook: value.wholeBook,
    question,
    quote: quote || null,
    history: turns,
    highlights,
    action,
    prompt,
    ...flags,
    ...quizExtras,
  }
}
