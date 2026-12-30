import '@tanstack/react-start/server-only'
import type Anthropic from '@anthropic-ai/sdk'
import type { Interactions } from '@google/genai'
import type OpenAI from 'openai'
import { isObject, only } from '../../shared/lib/json-shape.ts'
import type { AskTools } from '../ask/ask.ts'
import { type FileRead, REPO_ASK_FILE_CHARS } from './ask-context.ts'
import { parsePath } from './input.ts'

export const READ_FILE = 'read_file'
/** The most files one question reads, the most model calls it makes, and the most characters it reads in all. */
export const REPO_ASK_READS_MAX = 8
export const REPO_ASK_ROUNDS_MAX = 9
export const REPO_ASK_READ_CHARS = 240_000

const DESCRIPTION = 'Read one file of the repository at the pinned commit'

/** Strict, so the model's input always matches: one path, nothing else. */
const SCHEMA = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'The file’s path from the repository’s root, as the tree lists it.' },
  },
  required: ['path'],
  additionalProperties: false,
} as const

/**
 * Claude's form of the tool. Its input is one short path, so it isn't streamed eagerly: the API checks it against
 * the strict schema before it arrives.
 */
export const READ_FILE_CLAUDE: Anthropic.Beta.BetaTool = {
  name: READ_FILE,
  description: DESCRIPTION,
  input_schema: SCHEMA,
  strict: true,
}

/** The same tool as a Responses API function, whose arguments arrive as a JSON string. */
export const READ_FILE_OPENAI: OpenAI.Responses.FunctionTool = {
  type: 'function',
  name: READ_FILE,
  description: DESCRIPTION,
  parameters: { ...SCHEMA },
  strict: true,
}

/** The same tool as a Gemini Interactions API function. */
export const READ_FILE_GEMINI: Interactions.Function = {
  type: 'function',
  name: READ_FILE,
  description: DESCRIPTION,
  parameters: { ...SCHEMA },
}

/**
 * The path a call asks for, from Claude's input object or OpenAI's JSON arguments, checked as any repository path is.
 * A leading `./` or `/` means the root. Null when the call doesn't hold a path.
 */
export function pathOfCall(input: unknown): string | null {
  let value = input
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input)
    } catch {
      return null
    }
  }
  if (!isObject(value) || !only(value, ['path']) || typeof value.path !== 'string') return null
  const path = value.path.replace(/^\.?\/+/, '')
  return path ? parsePath(path) : null
}

/** What reading a path found: the file, or why it can't be read. */
export type FileLookup = FileRead | { ok: false; missing: true }

const LIMIT_NOTE = 'Answer with what you have.'

function lookupWords(path: string, found: Exclude<FileLookup, { ok: true }>): string {
  if ('missing' in found) return `${path} isn’t a file in this repository at this commit.`
  if ('unsent' in found) return `${path} can’t be read: it is ${found.unsent}.`
  if ('limited' in found)
    return `No more files can be read for now: the reader has opened as many repository files as Folio allows this hour. ${LIMIT_NOTE}`
  return `GitHub didn’t send ${path}. Answer without it, or try another file.`
}

/**
 * The read_file tool for one question about a repository. `read` fetches a path, cut at the characters it is given.
 * Each path it looks up counts as a read, at most REPO_ASK_READS_MAX, and REPO_ASK_READ_CHARS characters are read in
 * all. A read that can't happen answers the model in words, so the question carries on. Results are plain text, not
 * cited documents.
 */
export function repoTools(read: (path: string, maxChars: number) => Promise<FileLookup>): AskTools {
  let reads = 0
  let chars = 0
  const spent = () => reads >= REPO_ASK_READS_MAX || chars >= REPO_ASK_READ_CHARS
  return {
    claude: [READ_FILE_CLAUDE],
    openai: [READ_FILE_OPENAI],
    gemini: [READ_FILE_GEMINI],
    maxRounds: REPO_ASK_ROUNDS_MAX,
    get done() {
      return spent()
    },
    async call(name, input) {
      if (name !== READ_FILE) return `There is no tool named ${name}.`
      const path = pathOfCall(input)
      if (!path) {
        const asked = isObject(input) && typeof input.path === 'string' ? input.path : 'That'
        return `${asked} isn’t a path in this repository.`
      }
      if (reads >= REPO_ASK_READS_MAX)
        return `No more files can be read for this question: the limit is ${REPO_ASK_READS_MAX}. ${LIMIT_NOTE}`
      if (chars >= REPO_ASK_READ_CHARS)
        return `No more files can be read for this question: ${REPO_ASK_READ_CHARS.toLocaleString('en-US')} characters have been read. ${LIMIT_NOTE}`
      const max = Math.min(REPO_ASK_FILE_CHARS, REPO_ASK_READ_CHARS - chars)
      /** Every attempt counts, a path that isn't a file too: looking one up can fetch its folders from GitHub. */
      reads++
      const found = await read(path, max)
      if (!found.ok) return lookupWords(path, found)
      chars += found.text.length
      const file = `<file path="${path}">\n${found.text}\n</file>`
      return found.cut
        ? `${file}\n(Only the first ${max.toLocaleString('en-US')} characters of ${path} were read.)`
        : file
    },
    detail: () => ({ reads }),
  }
}
