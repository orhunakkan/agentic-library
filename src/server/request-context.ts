import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * What the log knows about the request being served: its id, its path, and the reader once their session is found. Kept in an
 * AsyncLocalStorage, so every `log` call made while serving the request finds it without being handed it.
 */
export interface RequestContext {
  requestId: string
  /** The path asked for, without its query, as error reports tag it. */
  path?: string
  userId?: number
}

export const requestContext = new AsyncLocalStorage<RequestContext>()

/** The id of the request being served, or undefined outside one. */
export const currentRequestId = (): string | undefined => requestContext.getStore()?.requestId

/** Notes the signed-in reader for the request's log line; nothing outside a request. */
export function noteRequestUser(userId: number): void {
  const context = requestContext.getStore()
  if (context) context.userId = userId
}
