import '@tanstack/react-start/server-only'
import OpenAI from 'openai'
import type { AskErrorCode } from '~/shared/ask/events'
import { BACK_MAX, FRONT_MAX } from '~/shared/flashcards/limits'
import { codePointCount } from '~/shared/lib/code-point-count'
import { isObject } from '~/shared/lib/json-shape'
import { type AiCall, type AiCallOptions, type AiTarget, askOnce, modelOf, type Spent } from '../ai-call.ts'
import { CHARS_PER_TOKEN } from '../ask/context.ts'
import { parseStudyAnswer } from '../ask/study-json.ts'
import {
  NOTE_CARDS_PROMPT,
  NOTE_CARDS_SCHEMA,
  NOTE_READ_MESSAGE,
  NOTE_READ_PROMPT,
  NOTE_SUMMARY_PROMPT,
  noteCardsMessage,
  noteSummaryMessage,
  PAGE_TEXT_SCHEMA,
} from './ai-prompt.ts'

/** The most characters a page's text keeps, as the table allows. */
export const PAGE_TEXT_MAX = 5_000

/** The most cards one answer offers. */
const CARDS_MAX = 12

/** The share of an endpoint's context a summary's or cards' pages may fill, leaving the rest for the prompt and answer. */
const ENDPOINT_PAGES_SHARE = 0.7

/** Which model reads a note. */
export type NoteAiTarget = AiTarget

export type NoteAiOptions = AiCallOptions

/** Why a call stopped: Ask's errors, or a model that didn't read the page's image. */
export type NoteAiError = AskErrorCode | 'no_vision'

/** A call's answer and the model that gave it, or why it stopped; either way, the tokens spent, for the audit. */
export type NoteAiResult<T> = Spent & ((T & { model: string }) | { error: NoteAiError })

export interface NoteCard {
  front: string
  back: string
}

/** Whether an endpoint answered 4xx because its model can't take an image. */
const refusesImages = (error: unknown) =>
  error instanceof OpenAI.APIError &&
  error.status !== undefined &&
  error.status >= 400 &&
  error.status < 500 &&
  /image|vision|multimodal/i.test(error.message)

/** Makes one call for a note, as `askOnce` does, or answers no_vision for an endpoint that refuses its image. */
const ask = (target: NoteAiTarget, call: AiCall, apiKey: string | null, options: NoteAiOptions) =>
  askOnce<'no_vision'>(target, call, apiKey, {
    ...options,
    log: 'note ai',
    onError: (error) => (target.provider === 'compatible' && call.png && refusesImages(error) ? 'no_vision' : null),
  })

const NONE_SPENT: Spent = { inputTokens: 0, outputTokens: 0 }

/**
 * A page's text as it is kept: line endings as \n, control characters other than line breaks and tabs dropped (the
 * database can't store a NUL), and cut to PAGE_TEXT_MAX characters, at the last line break before the limit when
 * there is one.
 */
function cutText(text: string): string {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\p{Cc}/gu, (char) => (char === '\n' || char === '\t' ? char : ''))
  const chars = [...clean.trim()]
  if (chars.length <= PAGE_TEXT_MAX) return chars.join('')
  const head = chars.slice(0, PAGE_TEXT_MAX).join('')
  const lineEnd = head.lastIndexOf('\n')
  return (lineEnd > 0 ? head.slice(0, lineEnd) : head).trimEnd()
}

/** A read's answer, or null when it isn't the schema. */
function parsePageText(text: string): { seen: boolean; text: string } | null {
  const answer = parseStudyAnswer(text)
  if (!answer || typeof answer.seen !== 'boolean' || typeof answer.text !== 'string') return null
  return { seen: answer.seen, text: answer.text }
}

/**
 * Reads the handwriting on one page's image. A model that says it saw no handwriting, or an endpoint that refuses
 * images, is no_vision; an answer that isn't the schema is bad_format, and a model that declines is failed.
 */
export async function readPage(
  target: NoteAiTarget,
  png: Uint8Array,
  apiKey: string | null,
  options: NoteAiOptions = {},
): Promise<NoteAiResult<{ text: string }>> {
  const call: AiCall = {
    system: NOTE_READ_PROMPT,
    text: NOTE_READ_MESSAGE,
    png,
    schema: { name: 'page_text', schema: PAGE_TEXT_SCHEMA },
    maxTokens: 4_000,
  }
  const answer = await ask(target, call, apiKey, options)
  if ('error' in answer) return { error: answer.error, ...NONE_SPENT }
  const spent = { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens }
  if (answer.text === null) return { error: 'failed', ...spent }
  const read = parsePageText(answer.text)
  if (!read) return { error: 'bad_format', ...spent }
  if (!read.seen) return { error: 'no_vision', ...spent }
  return { text: cutText(read.text), model: modelOf(target), ...spent }
}

/** Whether pages this long can't be sent to a reader's endpoint: they must fit seven tenths of its context. */
function tooLongFor(target: NoteAiTarget, message: string): boolean {
  if (target.provider !== 'compatible') return false
  return message.length / CHARS_PER_TOKEN > target.endpoint.contextTokens * ENDPOINT_PAGES_SHARE
}

/** A summary of the note from its pages' text, in plain text, at most 2,000 tokens. */
export async function summariseNote(
  target: NoteAiTarget,
  texts: readonly string[],
  apiKey: string | null,
  options: NoteAiOptions = {},
): Promise<NoteAiResult<{ summary: string }>> {
  const message = noteSummaryMessage(texts)
  if (tooLongFor(target, message)) return { error: 'too_long', ...NONE_SPENT }
  const answer = await ask(target, { system: NOTE_SUMMARY_PROMPT, text: message, maxTokens: 2_000 }, apiKey, options)
  if ('error' in answer) return { error: answer.error, ...NONE_SPENT }
  const spent = { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens }
  const summary = answer.text?.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  return summary ? { summary, model: modelOf(target), ...spent } : { error: 'failed', ...spent }
}

const cardText = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text && codePointCount(text) <= max ? text : null
}

/** An answer's cards, each with a front and back within the limits, at most 12; null when none is. */
export function parseNoteCards(value: unknown): NoteCard[] | null {
  if (!isObject(value) || !Array.isArray(value.cards)) return null
  const cards: NoteCard[] = []
  for (const card of value.cards) {
    if (!isObject(card)) continue
    const front = cardText(card.front, FRONT_MAX)
    const back = cardText(card.back, BACK_MAX)
    if (front && back) cards.push({ front, back })
  }
  return cards.length ? cards.slice(0, CARDS_MAX) : null
}

/** Flashcards from the note's pages' text, for the book it is attached to. */
export async function noteCards(
  target: NoteAiTarget,
  texts: readonly string[],
  bookTitle: string,
  apiKey: string | null,
  options: NoteAiOptions = {},
): Promise<NoteAiResult<{ cards: NoteCard[] }>> {
  const message = noteCardsMessage(texts, bookTitle)
  if (tooLongFor(target, message)) return { error: 'too_long', ...NONE_SPENT }
  const call: AiCall = {
    system: NOTE_CARDS_PROMPT,
    text: message,
    schema: { name: 'note_cards', schema: NOTE_CARDS_SCHEMA },
    maxTokens: 4_000,
  }
  const answer = await ask(target, call, apiKey, options)
  if ('error' in answer) return { error: answer.error, ...NONE_SPENT }
  const spent = { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens }
  if (answer.text === null) return { error: 'failed', ...spent }
  const cards = parseNoteCards(parseStudyAnswer(answer.text))
  return cards ? { cards, model: modelOf(target), ...spent } : { error: 'bad_format', ...spent }
}
