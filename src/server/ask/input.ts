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
  if (value.spoken !== undefined && (value.spoken !== true || action)) return null
  if (value.conversation !== undefined && (value.conversation !== true || !value.spoken)) return null
  if (value.tutor !== undefined && (value.tutor !== true || action)) return null
  return {
    episode,
    positionMs,
    question: asked.question,
    history,
    action,
    spoken: value.spoken === true,
    conversation: value.conversation === true,
    tutor: value.tutor === true,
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
  if (value.action !== undefined && !isAction(value.action)) return null
  const action = isAction(value.action) ? value.action : null
  if ((action === 'explain' || action === 'define') && !quote) return null
  if (action && ABOUT_THE_PAGES.includes(action) && quote) return null
  if (action && value.highlights === true) return null
  /** A study guide goes no further than the reader, whatever the whole-book switch says. */
  if (action === 'guide' && value.wholeBook) return null
  if (value.prompt !== undefined && !isPromptId(value.prompt)) return null
  const prompt = typeof value.prompt === 'string' ? value.prompt : null
  if (prompt && (action || value.highlights === true)) return null
  if (value.spoken !== undefined && value.spoken !== true) return null
  const spoken = value.spoken === true
  if (spoken && (action || prompt || value.highlights === true)) return null
  if (value.conversation !== undefined && (value.conversation !== true || !spoken)) return null
  if (value.tutor !== undefined && (value.tutor !== true || action)) return null
  const followUp = typeof value.followUp === 'string' ? value.followUp.toLowerCase() : null
  if (value.followUp !== undefined && (!followUp || !isUuid(followUp) || action !== 'quiz')) return null
  if (value.mixed !== undefined && (value.mixed !== true || action !== 'quiz')) return null
  return {
    position: where,
    wholeBook: value.wholeBook,
    question,
    quote: quote || null,
    history: turns,
    highlights: value.highlights === true,
    action,
    prompt,
    spoken,
    conversation: value.conversation === true,
    tutor: value.tutor === true,
    followUp,
    mixed: value.mixed === true,
  }
}
