import '@tanstack/react-start/server-only'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import type { TokenScope } from '../access-tokens/input.ts'
import type { WebFetchOptions } from '../articles/web-fetch.ts'
import type { Pool } from '../db.ts'
import { logError } from '../redact.ts'

/** What every tool of the MCP server is made of: who it acts for, and how it answers. */

export const NO_BOOK = 'No book with that id in this library.'
export const FAILED = 'Folio couldn’t answer that just now. Try again in a moment.'

/** Who the tools act for: the token's reader, the database, and what ask_book records and calls with. */
export interface McpReader {
  db: Pool
  userId: number
  /** What the caller may do: the write tools are there only for `write`. */
  scope: TokenScope
  /** The access token the request came with, recorded with each question. */
  tokenId: string | null
  /** The connected app the request came from, recorded the same way; null for an access token. */
  appId: string | null
  ip: string | null
  /** Stands in for the provider's API in tests. */
  fetch?: typeof fetch
  /** Stands in for the web an article is fetched from, in tests. */
  web?: WebFetchOptions
}

export const bookId = z
  .string()
  .refine(isBookSlug, 'Not a book id. Take one from list_books.')
  .describe('The book’s id, the `book` field from list_books.')

/** A time to try again, to the second and never early, as an agent can read it. */
export const retryTime = (at: Date) => `${new Date(Math.ceil(at.getTime() / 1000) * 1000).toISOString().slice(0, 19)}Z`

/** A tool's data, as JSON text for any client and as structured content for those that read it. */
export function jsonResult(data: object): CallToolResult & { structuredContent: object } {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { ...data } }
}

/** A refusal the agent reads and can recover from: a tool error, not a protocol error. */
export function toolError(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}

/**
 * Runs a tool's work, answering a plain tool error when it throws. The SDK would put the error's own message in the
 * answer, and a database error's message is not for an agent to read.
 */
export async function guarded(name: string, work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work()
  } catch (error) {
    logError(`mcp ${name}`, error)
    return toolError(FAILED)
  }
}

export const READ_ONLY = { readOnlyHint: true } as const
